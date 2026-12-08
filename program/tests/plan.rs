//! The whole plan, run against Phoenix's mainnet bytecode in LiteSVM:
//! open, readings, every refusal, both rules closing, and End.
use std::path::PathBuf;

use phoenix_rise::ix::constants::{
    PHOENIX_GLOBAL_CONFIGURATION, PHOENIX_LOG_AUTHORITY, PHOENIX_PROGRAM_ID,
};
use phoenix_rise::ix::delegate_trader::{DelegateTraderParams, create_delegate_trader_ix};
use phoenix_rise::ix::hawkeye::{
    HawkeyeReturnData, HawkeyeTraderViewAccounts, create_hawkeye_view_margin_for_asset_ix,
    decode_hawkeye_return_data,
};
use phoenix_rise::ix::market_order::{MarketOrderParams, create_place_market_order_ix};
use phoenix_rise::ix::constants::get_stop_loss_address;
#[allow(deprecated)]
use phoenix_rise::ix::place_stop_loss::{PlaceStopLossParams, create_place_stop_loss_ix};
use phoenix_rise::ix::update_trader_preference_bits::{
    TraderPreferenceToggleTarget, UpdateTraderPreferenceBitsParams, create_update_trader_preference_bits_ix,
};
use phoenix_rise::ix::types::{Direction, OrderFlags, SelfTradeBehavior, Side, StopLossOrderKind};
use phoenix_rise_litesvm_test::{
    FixtureActor, FixtureMarket, SdkLocalnetContext, SdkLocalnetProgram,
    default_sdk_localnet_fixture, find_sdk_localnet_program_paths, parse_pubkey, parse_pubkeys,
};
use solana_clock::Clock;
use solana_compute_budget_interface::ComputeBudgetInstruction;
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;
use standing_exit::error::Refusal;
use standing_exit::plan::{ACTIVE, CLOSED, TRIGGERED};

const LOTS: u64 = 100;

fn setup() -> (SdkLocalnetContext, Pubkey) {
    let paths = find_sdk_localnet_program_paths().expect("Phoenix BPF programs");
    let program_id = Pubkey::new_from_array(standing_exit::ID);
    let so = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/deploy/standing_exit.so");
    assert!(so.exists(), "run cargo build-sbf first");
    let mut ctx = SdkLocalnetContext::new_with_programs(
        default_sdk_localnet_fixture().unwrap(),
        paths,
        [SdkLocalnetProgram::new(program_id, so)],
    );
    ctx.execute_setup();
    ctx.svm.warp_to_slot(200);
    ctx.send_fixture_transaction("oracleSetPrices");
    ctx.send_fixture_transaction("splineUpdatePrices");
    ctx.add_signer("stranger", 1_000_000_000);
    (ctx, program_id)
}

fn market_order(
    ctx: &SdkLocalnetContext,
    signer: Pubkey,
    actor: &FixtureActor,
    market: &FixtureMarket,
    side: Side,
    flags: OrderFlags,
) -> Instruction {
    let params = MarketOrderParams::builder()
        .trader(signer)
        .trader_account(parse_pubkey(&actor.trader_account).unwrap())
        .perp_asset_map(parse_pubkey(&ctx.fixture.addresses.perp_asset_map).unwrap())
        .orderbook(parse_pubkey(&market.orderbook).unwrap())
        .spline_collection(parse_pubkey(&market.spline).unwrap())
        .global_trader_index(parse_pubkeys(&ctx.fixture.addresses.global_trader_index))
        .active_trader_buffer(parse_pubkeys(&ctx.fixture.addresses.active_trader_buffer))
        .side(side)
        .num_base_lots(LOTS)
        .min_base_lots_to_fill(LOTS)
        .min_quote_lots_to_fill(1)
        .self_trade_behavior(SelfTradeBehavior::CancelProvide)
        .order_flags(flags)
        .build()
        .unwrap();
    create_place_market_order_ix(params).unwrap().into()
}

fn base_lots(ctx: &mut SdkLocalnetContext, actor: &FixtureActor) -> i64 {
    let accounts = HawkeyeTraderViewAccounts {
        phoenix_program_id: *PHOENIX_PROGRAM_ID,
        global_config: *PHOENIX_GLOBAL_CONFIGURATION,
        global_trader_index: parse_pubkeys(&ctx.fixture.addresses.global_trader_index),
        active_trader_buffer: parse_pubkeys(&ctx.fixture.addresses.active_trader_buffer),
        perp_asset_map: parse_pubkey(&ctx.fixture.addresses.perp_asset_map).unwrap(),
        trader: parse_pubkey(&actor.trader_account).unwrap(),
    };
    let tx = ctx.send_instructions_with_metadata(
        vec![create_hawkeye_view_margin_for_asset_ix(accounts, 0).into()],
        "payer",
        "view",
    );
    match decode_hawkeye_return_data(&tx.return_data.data).unwrap() {
        HawkeyeReturnData::Asset(a) => a.base_lots,
        _ => panic!("expected asset"),
    }
}

const PERIOD: u32 = 900;
const SYMBOL: &str = "BTC";

struct Test {
    ctx: SdkLocalnetContext,
    program_id: Pubkey,
    actor: FixtureActor,
    market: FixtureMarket,
    plan: Pubkey,
    step: u64,
    /// Clock time when the test started; plans open at this time.
    t0: i64,
    /// Scheduled close, in seconds after `t0`. 0 = off.
    close_at_secs: i64,
}

impl Test {
    fn new(side: Side) -> Self {
        let (ctx, program_id) = setup();
        let (actor, market) = (ctx.actor("taker0"), ctx.market(SYMBOL));
        let trader_account = parse_pubkey(&actor.trader_account).unwrap();
        let (plan, _) =
            Pubkey::find_program_address(&[standing_exit::plan::PLAN_SEED, trader_account.as_ref()], &program_id);
        let t0 = ctx.svm.get_sysvar::<Clock>().unix_timestamp;
        let mut t = Self { ctx, program_id, actor, market, plan, step: 0, t0, close_at_secs: 0 };
        t.at(0, 100_000.0);
        let wallet = t.wallet();
        let open = market_order(&t.ctx, wallet, &t.actor, &t.market, side, OrderFlags::None);
        t.ctx.send_instructions(vec![open], &t.actor.seed.clone(), "open-position");
        t
    }

    fn wallet(&self) -> Pubkey {
        parse_pubkey(&self.actor.pubkey).unwrap()
    }
    fn trader_account(&self) -> Pubkey {
        parse_pubkey(&self.actor.trader_account).unwrap()
    }
    fn asset_map(&self) -> Pubkey {
        parse_pubkey(&self.ctx.fixture.addresses.perp_asset_map).unwrap()
    }
    fn ticks(&self, usd: f64) -> u64 {
        self.market.price_usd_to_ticks(usd, self.ctx.fixture_mint("fakeUsdc").decimals)
    }

    /// Move the clock to `secs` after the plan's start, without touching the price.
    fn clock(&mut self, secs: i64, slots: u64) {
        let mut clock = self.ctx.svm.get_sysvar::<Clock>();
        clock.slot += slots;
        clock.unix_timestamp = self.t0 + secs;
        self.ctx.svm.warp_to_slot(clock.slot);
        self.ctx.svm.set_sysvar::<Clock>(&clock);
    }

    /// Move the clock and give Phoenix a fresh price.
    fn at(&mut self, secs: i64, price_usd: f64) {
        self.clock(secs, 2);
        self.ctx.move_market_price_usd(SYMBOL, price_usd);
    }

    fn send(&mut self, ix: Instruction, signer: &str) -> Result<u64, String> {
        // A distinct compute limit per call keeps otherwise identical transactions unique.
        self.step += 1;
        let limit = ComputeBudgetInstruction::set_compute_unit_limit(1_400_000 - self.step as u32);
        match self.ctx.try_send_instructions_with_metadata(vec![limit, ix], signer) {
            Ok(meta) => {
                if std::env::var("LOGS").is_ok() {
                    println!("{}", meta.logs.join("\n"));
                }
                Ok(meta.compute_units_consumed)
            }
            Err(e) => {
                if std::env::var("LOGS").is_ok() {
                    println!("{}", e.meta.logs.join("\n"));
                }
                Err(format!("{:?}", e.err))
            }
        }
    }

    fn refused(&mut self, ix: Instruction, signer: &str, refusal: Refusal) {
        let err = self.send(ix, signer).expect_err("must be refused");
        assert!(err.contains(&format!("Custom({})", refusal as u32)), "wanted {refusal:?}, got {err}");
        println!("refused: {refusal:?}");
    }

    fn open_ix(&self, signer: Pubkey, time_periods: u32, level_usd: f64) -> Instruction {
        let mut data = vec![standing_exit::OPEN];
        data.extend_from_slice(&PERIOD.to_le_bytes());
        data.extend_from_slice(&time_periods.to_le_bytes());
        let level = if level_usd == 0.0 { 0 } else { self.ticks(level_usd) };
        data.extend_from_slice(&level.to_le_bytes());
        let close_at = if self.close_at_secs == 0 { 0 } else { self.t0 + self.close_at_secs };
        data.extend_from_slice(&close_at.to_le_bytes());
        let accounts = vec![
            AccountMeta::new(signer, true),
            AccountMeta::new(self.plan, false),
            AccountMeta::new_readonly(self.trader_account(), false),
            AccountMeta::new_readonly(self.asset_map(), false),
            AccountMeta::new_readonly(parse_pubkey(&self.market.orderbook).unwrap(), false),
            AccountMeta::new_readonly(Pubkey::default(), false),
        ];
        Instruction { program_id: self.program_id, accounts, data }
    }

    fn delegate_ix(&self, to: Pubkey) -> Instruction {
        let params = DelegateTraderParams::builder()
            .trader_wallet(self.wallet())
            .trader_account(self.trader_account())
            .new_position_authority(to)
            .build()
            .unwrap();
        create_delegate_trader_ix(params).unwrap().into()
    }

    /// The owner's one approval: store the rules and hand over close rights.
    /// Phoenix's "position authority swap" capability; `false` switches it off.
    fn swap_ix(&self, allowed: bool) -> Instruction {
        let params = UpdateTraderPreferenceBitsParams::builder()
            .trader_wallet(self.wallet())
            .trader_account(self.trader_account())
            .toggle(TraderPreferenceToggleTarget::PositionAuthoritySwap, allowed)
            .build()
            .unwrap();
        create_update_trader_preference_bits_ix(params).unwrap().into()
    }

    fn open_plan(&mut self, time_periods: u32, level_usd: f64) {
        // With the swap capability switched on, a plan cannot be opened.
        let owner = self.actor.seed.clone();
        self.send(self.swap_ix(true), &owner).expect("allow swap");
        self.refused(self.open_ix(self.wallet(), time_periods, level_usd), &owner, Refusal::SwapNotLocked);
        let ixs = vec![self.swap_ix(false), self.open_ix(self.wallet(), time_periods, level_usd), self.delegate_ix(self.plan)];
        self.ctx.send_instructions(ixs, &self.actor.seed.clone(), "open-plan");
    }

    fn record_ix(&self) -> Instruction {
        let accounts =
            vec![AccountMeta::new(self.plan, false), AccountMeta::new_readonly(self.asset_map(), false)];
        Instruction { program_id: self.program_id, accounts, data: vec![standing_exit::RECORD] }
    }

    fn act_ix(&self, market: &FixtureMarket) -> Instruction {
        let gti = parse_pubkeys(&self.ctx.fixture.addresses.global_trader_index);
        let atb = parse_pubkeys(&self.ctx.fixture.addresses.active_trader_buffer);
        let mut accounts = vec![
            AccountMeta::new(self.plan, false),
            AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
            AccountMeta::new_readonly(*PHOENIX_LOG_AUTHORITY, false),
            AccountMeta::new(*PHOENIX_GLOBAL_CONFIGURATION, false),
            AccountMeta::new(self.trader_account(), false),
            AccountMeta::new(self.asset_map(), false),
            AccountMeta::new(parse_pubkey(&market.orderbook).unwrap(), false),
            AccountMeta::new(parse_pubkey(&market.spline).unwrap(), false),
        ];
        accounts.extend(gti.iter().chain(atb.iter()).map(|k| AccountMeta::new(*k, false)));
        let data = vec![standing_exit::ACT, gti.len() as u8, atb.len() as u8];
        Instruction { program_id: self.program_id, accounts, data }
    }

    fn end_ix(&self, signer: Pubkey) -> Instruction {
        let accounts = vec![AccountMeta::new(signer, true), AccountMeta::new(self.plan, false)];
        Instruction { program_id: self.program_id, accounts, data: vec![standing_exit::END] }
    }

    fn stop_address(&self) -> Pubkey {
        get_stop_loss_address(&self.trader_account(), 0).unwrap()
    }

    /// The owner's ordinary Phoenix stop for a long, placed with their own wallet.
    fn backup_stop_ix(&self, trigger_usd: f64, execution_usd: f64) -> Instruction {
        let params = PlaceStopLossParams::builder()
            .funder(self.wallet())
            .trader_account(self.trader_account())
            .position_authority(self.wallet())
            .perp_asset_map(self.asset_map())
            .orderbook(parse_pubkey(&self.market.orderbook).unwrap())
            .spline_collection(parse_pubkey(&self.market.spline).unwrap())
            .global_trader_index(parse_pubkeys(&self.ctx.fixture.addresses.global_trader_index))
            .active_trader_buffer(parse_pubkeys(&self.ctx.fixture.addresses.active_trader_buffer))
            .stop_loss_account(self.stop_address())
            .asset_id(0)
            .trigger_price(self.ticks(trigger_usd))
            .execution_price(self.ticks(execution_usd))
            .trade_side(Side::Ask)
            .execution_direction(Direction::LessThan)
            .order_kind(StopLossOrderKind::IOC)
            .build()
            .unwrap();
        #[allow(deprecated)]
        let ix = create_place_stop_loss_ix(params).unwrap();
        ix.into()
    }

    fn tidy_ix(&self) -> Instruction {
        let accounts = vec![
            AccountMeta::new(self.plan, false),
            AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
            AccountMeta::new_readonly(*PHOENIX_LOG_AUTHORITY, false),
            AccountMeta::new_readonly(*PHOENIX_GLOBAL_CONFIGURATION, false),
            AccountMeta::new(self.wallet(), false),
            AccountMeta::new(self.trader_account(), false),
            AccountMeta::new(self.stop_address(), false),
            AccountMeta::new_readonly(Pubkey::default(), false),
        ];
        Instruction { program_id: self.program_id, accounts, data: vec![standing_exit::TIDY] }
    }

    fn stop_exists(&self) -> bool {
        self.ctx.svm.get_account(&self.stop_address()).is_some_and(|a| a.lamports > 0 && !a.data.is_empty())
    }

    fn record(&mut self) -> u64 {
        self.send(self.record_ix(), "stranger").expect("record")
    }
    fn act(&mut self) -> u64 {
        let ix = self.act_ix(&self.market.clone());
        self.send(ix, "stranger").expect("act")
    }
    /// (status, reason) as stored in the plan account.
    fn status(&self) -> (u8, u8) {
        let data = self.ctx.svm.get_account(&self.plan).expect("plan account").data;
        let u = |o: usize| u64::from_le_bytes(data[o..o + 8].try_into().unwrap());
        println!("plan: entry={} level={} buckets=[{}, {}, {}] period={} status={} reason={}",
            u(96), u(104), u(136), u(144), u(152), u(160) as u32, data[168], data[171]);
        (data[168], data[171])
    }
    fn lots(&mut self) -> i64 {
        base_lots(&mut self.ctx, &self.actor.clone())
    }
}

#[test]
fn level_rule_ignores_a_dip_and_closes_when_a_period_ends_below() {
    let mut t = Test::new(Side::Bid);
    let (wallet, stranger, plan) = (t.wallet(), t.ctx.signer_pubkey("stranger"), t.plan);

    t.refused(t.open_ix(stranger, 12, 99_000.0), "stranger", Refusal::NotOwner);
    t.refused(t.open_ix(wallet, 0, 0.0), &t.actor.seed.clone(), Refusal::BadSettings);
    t.refused(t.open_ix(wallet, 0, 101_000.0), &t.actor.seed.clone(), Refusal::BadSettings);
    t.open_plan(12, 99_000.0);
    assert_eq!(t.status(), (ACTIVE, 0));

    t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::RuleNotMet);
    t.refused(t.record_ix(), "stranger", Refusal::NotReadingTime);

    // Period 1 ends. The first reading is a dip below the level; the next two are above.
    t.at(902, 98_500.0);
    println!("record CU={}", t.record());
    t.refused(t.record_ix(), "stranger", Refusal::AlreadyRead);
    t.at(912, 99_500.0);
    t.record();
    t.at(925, 99_600.0);
    t.record();
    assert_eq!(t.status(), (ACTIVE, 0), "one low reading must not trigger");
    t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::RuleNotMet);

    // A price Phoenix has not refreshed is not used.
    t.clock(1_801, 30);
    t.refused(t.record_ix(), "stranger", Refusal::StalePrice);

    // Period 2 ends below the level on all three readings.
    for secs in [1_802, 1_812, 1_822] {
        t.at(secs, 98_800.0);
        t.record();
    }
    assert_eq!(t.status(), (TRIGGERED, 2));
    t.refused(t.act_ix(&t.ctx.market("ETH")), "stranger", Refusal::WrongMarket);
    assert_eq!(t.lots(), LOTS as i64);
    println!("act CU={}", t.act());
    assert_eq!(t.lots(), 0, "the plan's close must flatten the position");
    assert_eq!(t.status(), (CLOSED, 2));
    t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::NotActive);
    t.refused(t.record_ix(), "stranger", Refusal::NotActive);

    // End: only the owner, who also takes position authority back.
    t.refused(t.end_ix(stranger), "stranger", Refusal::NotOwner);
    let ixs = vec![t.end_ix(wallet), t.delegate_ix(wallet)];
    t.ctx.send_instructions(ixs, &t.actor.seed.clone(), "end");
    assert!(t.ctx.svm.get_account(&plan).map_or(true, |a| a.lamports == 0), "plan account must be gone");
}

#[test]
fn time_rule_closes_a_long_that_is_not_in_profit_after_three_hours() {
    let mut t = Test::new(Side::Bid);
    t.open_plan(12, 0.0);
    // Flat at the end of period 12: not in profit once fees are counted.
    t.at(12 * 900 + 3, 100_020.0);
    t.record();
    t.at(12 * 900 + 14, 100_030.0);
    t.record();
    assert_eq!(t.status(), (ACTIVE, 0), "two readings wait for the window to pass");
    // In this fixture nothing bids within 0.5% of this price, so the bounded
    // close does not fill. The plan stays triggered instead of selling lower.
    t.at(12 * 900 + 40, 100_030.0);
    t.act();
    assert_eq!(t.status(), (TRIGGERED, 1));
    assert_eq!(t.lots(), LOTS as i64);
    // Once there is a bid inside the bound, anyone can finish the close.
    t.at(12 * 900 + 60, 99_900.0);
    println!("act CU={}", t.act());
    assert_eq!(t.status(), (CLOSED, 1));
    assert_eq!(t.lots(), 0);
}

#[test]
fn time_rule_leaves_a_winning_short_open() {
    let mut t = Test::new(Side::Ask);
    t.open_plan(12, 101_000.0);
    for secs in [3, 13, 23] {
        t.at(12 * 900 + secs, 99_500.0);
        t.record();
    }
    assert_eq!(t.status(), (ACTIVE, 0));
    t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::RuleNotMet);
    assert_eq!(t.lots(), -(LOTS as i64));
    // Later a period ends above the short's level: the level rule closes it.
    for secs in [3, 13, 23] {
        t.at(13 * 900 + secs, 101_200.0);
        t.record();
    }
    t.act();
    assert_eq!(t.status(), (CLOSED, 2));
    assert_eq!(t.lots(), 0);
}

#[test]
fn scheduled_close_exits_at_its_time_without_a_price_reading() {
    let mut t = Test::new(Side::Bid);
    let owner = t.actor.seed.clone();
    // A close time that has already passed is refused.
    t.close_at_secs = -60;
    t.send(t.swap_ix(false), &owner).expect("lock swap");
    t.refused(t.open_ix(t.wallet(), 0, 0.0), &owner, Refusal::BadSettings);
    // Close 90 minutes from now, the last trading minutes before the report.
    t.close_at_secs = 5_400;
    t.open_plan(0, 0.0);
    t.at(5_399, 99_900.0);
    t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::RuleNotMet);
    // No price reading is needed: at the time, anyone can close it.
    t.at(5_400, 99_900.0);
    println!("act CU={}", t.act());
    assert_eq!(t.status(), (CLOSED, 3));
    assert_eq!(t.lots(), 0);
}

/// A stand-in for Phoenix (tests/attacker) that replays the plan's signature
/// into the real Phoenix program with an order that is not reduce-only.
const ATTACKER: Pubkey = Pubkey::new_from_array([7; 32]);

#[test]
fn act_and_tidy_refuse_a_program_that_is_not_phoenix() {
    let so = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/attacker/target/deploy/standing_exit_attacker.so");
    assert!(so.exists(), "run cargo build-sbf in program/tests/attacker first");
    let mut t = Test::new(Side::Bid);
    t.ctx.load_program_from_path(&ATTACKER, &so);
    t.close_at_secs = 600;
    t.open_plan(0, 0.0);
    t.at(600, 99_900.0);
    // Same accounts as a real close, but the "Phoenix" account is the stand-in,
    // the real Phoenix program sits in the log slot and the log authority rides
    // along as one more trader-buffer account.
    let mut ix = t.act_ix(&t.market.clone());
    ix.accounts[1] = AccountMeta::new_readonly(ATTACKER, false);
    ix.accounts[2] = AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false);
    ix.accounts.push(AccountMeta::new(*PHOENIX_LOG_AUTHORITY, false));
    ix.data[2] += 1;
    match t.send(ix, "stranger") {
        Ok(_) => panic!("plan signature replayed: position went from {LOTS} to {} lots", t.lots()),
        Err(e) => assert!(e.contains(&format!("Custom({})", Refusal::NotPhoenix as u32)), "got {e}"),
    }
    println!("refused: NotPhoenix");
    assert_eq!(t.lots(), LOTS as i64);
    let mut ix = t.tidy_ix();
    ix.accounts[1] = AccountMeta::new_readonly(ATTACKER, false);
    t.act();
    assert_eq!((t.status(), t.lots()), ((CLOSED, 3), 0));
    t.refused(ix, "stranger", Refusal::NotPhoenix);
}

#[test]
fn backup_stop_survives_the_handover_and_is_cancelled_after_the_close() {
    let mut t = Test::new(Side::Bid);
    // One approval: backup stop first, then the rules, then the handover.
    let ixs = vec![
        t.swap_ix(false),
        t.backup_stop_ix(98_100.0, 97_600.0),
        t.open_ix(t.wallet(), 12, 99_000.0),
        t.delegate_ix(t.plan),
    ];
    let limit = ComputeBudgetInstruction::set_compute_unit_limit(1_400_000);
    let tx = t.ctx.send_instructions_with_metadata(
        [vec![limit], ixs].concat(),
        &t.actor.seed.clone(),
        "open-with-backup-stop",
    );
    println!("open CU={}", tx.compute_units_consumed);
    assert!(t.stop_exists(), "the stop must still exist after the handover");

    t.refused(t.tidy_ix(), "stranger", Refusal::RuleNotMet);
    for secs in [902, 912, 922] {
        t.at(secs, 98_800.0);
        t.record();
    }
    t.act();
    assert_eq!((t.status(), t.lots()), ((CLOSED, 2), 0));
    assert!(t.stop_exists(), "the close alone leaves the stop in place");
    let mut other_market = t.tidy_ix();
    other_market.accounts[6] = AccountMeta::new(get_stop_loss_address(&t.trader_account(), 1).unwrap(), false);
    t.refused(other_market, "stranger", Refusal::WrongMarket);
    let before = t.ctx.svm.get_account(&t.wallet()).unwrap().lamports;
    println!("tidy CU={}", t.send(t.tidy_ix(), "stranger").expect("tidy"));
    assert!(!t.stop_exists(), "the stop must be gone");
    let refund = t.ctx.svm.get_account(&t.wallet()).unwrap().lamports - before;
    println!("stop rent returned to the owner: {refund} lamports");
    assert!(refund > 0);
}

mod news {
    use super::*;
    use solana_account::Account;

    const WORLD: &str = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM";
    const WORLD_AUTHORITY: &str = "DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg";

    /// A World market account laid out as World documents it. `settled`: YES redemption in bps.
    fn put_market(t: &mut Test, at: Pubkey, owner: &str, settled: Option<u16>) {
        let mut data = vec![0u8; 320];
        data[..8].copy_from_slice(&[219, 190, 213, 55, 0, 227, 198, 154]);
        data[8..40].copy_from_slice(parse_pubkey(WORLD_AUTHORITY).unwrap().as_ref());
        data[224..226].copy_from_slice(&1u16.to_le_bytes());
        if let Some(bps) = settled {
            data[176..184].copy_from_slice(&123_456u64.to_le_bytes());
            data[184..186].copy_from_slice(&bps.to_le_bytes());
        }
        let account = Account { lamports: 3_000_000, data, owner: parse_pubkey(owner).unwrap(), executable: false, rent_epoch: 0 };
        t.ctx.svm.set_account(at, account).unwrap();
    }

    fn open_news_ix(t: &Test, market: Pubkey, want: u8) -> Instruction {
        let mut ix = t.open_ix(t.wallet(), 0, 0.0);
        ix.data[1..5].copy_from_slice(&60u32.to_le_bytes());
        ix.data.extend_from_slice(market.as_ref());
        ix.data.push(want);
        ix.accounts.push(AccountMeta::new_readonly(market, false));
        ix
    }

    fn news_ix(t: &Test, market: Pubkey) -> Instruction {
        let accounts = vec![AccountMeta::new(t.plan, false), AccountMeta::new_readonly(market, false)];
        Instruction { program_id: t.program_id, accounts, data: vec![standing_exit::NEWS] }
    }

    fn open_news(t: &mut Test, market: Pubkey, want: u8) {
        let owner = t.actor.seed.clone();
        let ixs = vec![t.swap_ix(false), open_news_ix(t, market, want), t.delegate_ix(t.plan)];
        t.ctx.send_instructions(ixs, &owner, "open-news-plan");
    }

    #[test]
    fn news_plan_with_a_deadline_closes_even_if_the_world_account_is_gone() {
        let mut t = Test::new(Side::Bid);
        let market = Pubkey::new_unique();
        put_market(&mut t, market, WORLD, None);
        t.close_at_secs = 600;
        open_news(&mut t, market, 1);
        t.at(300, 99_900.0);
        t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::RuleNotMet);
        // World closes the market account before the result is read.
        t.ctx.svm.set_account(market, Account::default()).unwrap();
        t.refused(news_ix(&t, market), "stranger", Refusal::NotWorld);
        t.at(600, 99_900.0);
        t.act();
        assert_eq!((t.status(), t.lots()), ((CLOSED, 3), 0));
    }

    #[test]
    fn news_exit_closes_once_the_world_market_settles_on_the_chosen_result() {
        let mut t = Test::new(Side::Bid);
        let owner = t.actor.seed.clone();
        let (market, fake, other) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        t.send(t.swap_ix(false), &owner).expect("lock swap");

        // Only a market of World's own program can be used, and only before it settles.
        put_market(&mut t, fake, "11111111111111111111111111111111", None);
        t.refused(open_news_ix(&t, fake, 2), &owner, Refusal::NotWorld);
        put_market(&mut t, market, WORLD, Some(0));
        t.refused(open_news_ix(&t, market, 2), &owner, Refusal::BadSettings);
        // Nor one already settled to a split result, which could never close it.
        put_market(&mut t, market, WORLD, Some(5_000));
        t.refused(open_news_ix(&t, market, 2), &owner, Refusal::BadSettings);

        put_market(&mut t, market, WORLD, None);
        open_news(&mut t, market, 2);
        assert_eq!(t.status(), (ACTIVE, 0));

        // Open market: nobody can close it yet.
        t.refused(news_ix(&t, market), "stranger", Refusal::RuleNotMet);
        t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::RuleNotMet);
        put_market(&mut t, other, WORLD, Some(0));
        t.refused(news_ix(&t, other), "stranger", Refusal::WrongMarket);

        // A voided event (split payout) is not the chosen result.
        put_market(&mut t, market, WORLD, Some(5_000));
        t.refused(news_ix(&t, market), "stranger", Refusal::RuleNotMet);

        // Settles NO, the result the owner chose: any wallet can close.
        put_market(&mut t, market, WORLD, Some(0));
        println!("news CU={}", t.send(news_ix(&t, market), "stranger").expect("news"));
        assert_eq!(t.status(), (TRIGGERED, 4));
        println!("act CU={}", t.act());
        assert_eq!(t.status(), (CLOSED, 4));
        assert_eq!(t.lots(), 0);
    }

    #[test]
    fn news_exit_leaves_the_position_open_on_the_other_result() {
        let mut t = Test::new(Side::Bid);
        let market = Pubkey::new_unique();
        put_market(&mut t, market, WORLD, None);
        open_news(&mut t, market, 1);
        put_market(&mut t, market, WORLD, Some(0));
        t.refused(news_ix(&t, market), "stranger", Refusal::RuleNotMet);
        t.refused(t.act_ix(&t.market.clone()), "stranger", Refusal::RuleNotMet);
        assert_eq!(t.status(), (ACTIVE, 0));
        assert_eq!(t.lots(), LOTS as i64);
    }
}
