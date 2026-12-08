//! Drives Phoenix's real mainnet program on a local mainnet fork (surfpool).
//! Play money only: the fork's USDC balance is set with a cheatcode.
use std::str::FromStr;

use phoenix_rise::api::PhoenixMetadata;
use phoenix_rise::core::PhoenixTxBuilder;
use phoenix_rise::ix::constants::{PHOENIX_GLOBAL_CONFIGURATION, PHOENIX_PROGRAM_ID};
use phoenix_rise::ix::hawkeye::{
    HawkeyeReturnData, HawkeyeTraderViewAccounts, create_hawkeye_view_margin_for_asset_ix,
    decode_hawkeye_return_data,
};
use phoenix_rise::ix::market_order::{MarketOrderParams, create_place_market_order_ix};
use phoenix_rise::ix::types::{OrderFlags, SelfTradeBehavior, Side};
use phoenix_rise::types::prelude::{ExchangeResponse, ExchangeView};
use solana_commitment_config::CommitmentConfig;
use solana_compute_budget_interface::ComputeBudgetInstruction;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::{Keypair, read_keypair_file};
use solana_pubkey::Pubkey;
use solana_rpc_client::nonblocking::rpc_client::RpcClient;
use solana_signer::Signer;
use solana_transaction::Transaction;

type R<T> = Result<T, Box<dyn std::error::Error>>;

struct Lab {
    rpc: RpcClient,
    kp: Keypair,
    meta: PhoenixMetadata,
    /// The trader whose position is acted on; the signer may be anyone.
    owner: Pubkey,
}

fn pk(s: &str) -> Pubkey {
    Pubkey::from_str(s).unwrap()
}

impl Lab {
    fn trader_account(&self) -> Pubkey {
        let authority = self.owner;
        Pubkey::find_program_address(&[b"trader", authority.as_ref(), &[0, 0]], &*PHOENIX_PROGRAM_ID).0
    }

    async fn send(&self, mut ixs: Vec<Instruction>, label: &str) -> R<()> {
        ixs.insert(0, ComputeBudgetInstruction::set_compute_unit_limit(1_400_000).into());
        let bh = self.rpc.get_latest_blockhash().await?;
        let tx = Transaction::new_signed_with_payer(&ixs, Some(&self.kp.pubkey()), &[&self.kp], bh);
        match self.rpc.send_and_confirm_transaction(&tx).await {
            Ok(sig) => println!("{label}: ok {sig}"),
            Err(e) => {
                let sim = self.rpc.simulate_transaction(&tx).await?;
                for l in sim.value.logs.unwrap_or_default() {
                    println!("  {l}");
                }
                return Err(format!("{label}: {e}").into());
            }
        }
        Ok(())
    }

    fn order(&self, symbol: &str, lots: u64, side: Side, flags: OrderFlags) -> R<Instruction> {
        let m = self.meta.get_market(symbol).ok_or("no market")?;
        let k = self.meta.keys();
        let params = MarketOrderParams::builder()
            .trader(self.kp.pubkey())
            .trader_account(self.trader_account())
            .perp_asset_map(pk(&k.perp_asset_map))
            .orderbook(pk(&m.market_pubkey))
            .spline_collection(pk(&m.spline_pubkey))
            .global_trader_index(k.global_trader_index.iter().map(|s| pk(s)).collect())
            .active_trader_buffer(k.active_trader_buffer.iter().map(|s| pk(s)).collect())
            .side(side)
            .num_base_lots(lots)
            .min_base_lots_to_fill(lots)
            .min_quote_lots_to_fill(1)
            .self_trade_behavior(SelfTradeBehavior::CancelProvide)
            .order_flags(flags)
            .build()?;
        Ok(create_place_market_order_ix(params)?.into())
    }

    async fn position(&self, symbol: &str) -> R<i64> {
        let m = self.meta.get_market(symbol).ok_or("no market")?;
        let k = self.meta.keys();
        let accounts = HawkeyeTraderViewAccounts {
            phoenix_program_id: *PHOENIX_PROGRAM_ID,
            global_config: *PHOENIX_GLOBAL_CONFIGURATION,
            global_trader_index: k.global_trader_index.iter().map(|s| pk(s)).collect(),
            active_trader_buffer: k.active_trader_buffer.iter().map(|s| pk(s)).collect(),
            perp_asset_map: pk(&k.perp_asset_map),
            trader: self.trader_account(),
        };
        let ix: Instruction = create_hawkeye_view_margin_for_asset_ix(accounts, m.asset_id).into();
        let bh = self.rpc.get_latest_blockhash().await?;
        let tx = Transaction::new_signed_with_payer(&[ix], Some(&self.kp.pubkey()), &[&self.kp], bh);
        let sim = self.rpc.simulate_transaction(&tx).await?.value;
        if let Some(err) = sim.err {
            for l in sim.logs.unwrap_or_default() {
                println!("  {l}");
            }
            return Err(format!("view: {err:?}").into());
        }
        let data = sim.return_data.ok_or("no return data")?.data.0;
        let bytes = b64(&data)?;
        match decode_hawkeye_return_data(&bytes)? {
            HawkeyeReturnData::Asset(a) => Ok(a.base_lots),
            _ => Err("expected asset view".into()),
        }
    }
}

const PLAN_PROGRAM: &str = "2EDYFWLbhBtqVmE3F9qaMUh44fw1La9HeCCkbftRZ5vQ";

impl Lab {
    fn program(&self) -> Pubkey {
        pk(&std::env::var("PLAN_PROGRAM").unwrap_or(PLAN_PROGRAM.into()))
    }
    fn plan(&self) -> Pubkey {
        Pubkey::find_program_address(&[b"plan", self.trader_account().as_ref()], &self.program()).0
    }
    fn asset_map(&self) -> Pubkey {
        pk(&self.meta.keys().perp_asset_map)
    }

    fn open_plan_ixs(&self, symbol: &str, period: u32, time_periods: u32, level_ticks: u64, close_at: i64, news: Option<(Pubkey, u8)>) -> Vec<Instruction> {
        use phoenix_rise::ix::delegate_trader::{DelegateTraderParams, create_delegate_trader_ix};
        use phoenix_rise::ix::update_trader_preference_bits::{
            TraderPreferenceToggleTarget, UpdateTraderPreferenceBitsParams, create_update_trader_preference_bits_ix,
        };
        let m = self.meta.get_market(symbol).unwrap();
        let lock = UpdateTraderPreferenceBitsParams::builder()
            .trader_wallet(self.kp.pubkey())
            .trader_account(self.trader_account())
            .toggle(TraderPreferenceToggleTarget::PositionAuthoritySwap, false)
            .build()
            .unwrap();
        let mut data = vec![0u8];
        data.extend_from_slice(&period.to_le_bytes());
        data.extend_from_slice(&time_periods.to_le_bytes());
        data.extend_from_slice(&level_ticks.to_le_bytes());
        data.extend_from_slice(&close_at.to_le_bytes());
        let mut accounts = vec![
            AccountMeta::new(self.kp.pubkey(), true),
            AccountMeta::new(self.plan(), false),
            AccountMeta::new_readonly(self.trader_account(), false),
            AccountMeta::new_readonly(self.asset_map(), false),
            AccountMeta::new_readonly(pk(&m.market_pubkey), false),
            AccountMeta::new_readonly(Pubkey::default(), false),
        ];
        if let Some((market, want)) = news {
            data.extend_from_slice(market.as_ref());
            data.push(want);
            accounts.push(AccountMeta::new_readonly(market, false));
        }
        let open = Instruction { program_id: self.program(), accounts, data };
        let delegate = DelegateTraderParams::builder()
            .trader_wallet(self.kp.pubkey())
            .trader_account(self.trader_account())
            .new_position_authority(self.plan())
            .build()
            .unwrap();
        vec![
            create_update_trader_preference_bits_ix(lock).unwrap().into(),
            open,
            create_delegate_trader_ix(delegate).unwrap().into(),
        ]
    }

    fn record_ix(&self) -> Instruction {
        let accounts = vec![AccountMeta::new(self.plan(), false), AccountMeta::new_readonly(self.asset_map(), false)];
        Instruction { program_id: self.program(), accounts, data: vec![1] }
    }

    /// Anyone: marks the plan triggered if its World market has settled on the chosen result.
    fn news_ix(&self, market: Pubkey) -> Instruction {
        let accounts = vec![AccountMeta::new(self.plan(), false), AccountMeta::new_readonly(market, false)];
        Instruction { program_id: self.program(), accounts, data: vec![5] }
    }

    fn act_ix(&self, symbol: &str) -> Instruction {
        use phoenix_rise::ix::constants::PHOENIX_LOG_AUTHORITY;
        let m = self.meta.get_market(symbol).unwrap();
        let k = self.meta.keys();
        let mut accounts = vec![
            AccountMeta::new(self.plan(), false),
            AccountMeta::new_readonly(*PHOENIX_PROGRAM_ID, false),
            AccountMeta::new_readonly(*PHOENIX_LOG_AUTHORITY, false),
            AccountMeta::new(*PHOENIX_GLOBAL_CONFIGURATION, false),
            AccountMeta::new(self.trader_account(), false),
            AccountMeta::new(self.asset_map(), false),
            AccountMeta::new(pk(&m.market_pubkey), false),
            AccountMeta::new(pk(&m.spline_pubkey), false),
        ];
        let idx: Vec<&String> = k.global_trader_index.iter().chain(k.active_trader_buffer.iter()).collect();
        accounts.extend(idx.iter().map(|s| AccountMeta::new(pk(s), false)));
        let data = vec![2, k.global_trader_index.len() as u8, k.active_trader_buffer.len() as u8];
        Instruction { program_id: self.program(), accounts, data }
    }

    async fn status(&self) -> R<String> {
        let d = self.rpc.get_account_data(&self.plan()).await?;
        let u = |o: usize| u64::from_le_bytes(d[o..o + 8].try_into().unwrap());
        Ok(format!(
            "entry={} level={} start={} period_secs={} buckets=[{}, {}, {}] reading_period={} status={} reason={} close_at={} news_on={}",
            u(96), u(104), u(112) as i64, u(120) as i64, u(136), u(144), u(152), u(160) as u32, d[168], d[171],
            if d.len() >= 200 { u(192) as i64 } else { 0 },
            if d.len() >= 232 { d[174] } else { 0 }
        ))
    }
}

fn b64(s: &str) -> R<Vec<u8>> {
    let out = std::process::Command::new("base64").arg("-d").stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped()).spawn().and_then(|mut c| {
            use std::io::Write;
            c.stdin.take().unwrap().write_all(s.as_bytes())?;
            c.wait_with_output()
        })?;
    Ok(out.stdout)
}

#[tokio::main]
async fn main() -> R<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rpc_url = std::env::var("FORK_RPC").unwrap_or("http://127.0.0.1:8999".into());
    let exchange: ExchangeResponse =
        serde_json::from_str(&std::fs::read_to_string(std::env::var("EXCHANGE_JSON")?)?)?;
    let meta = PhoenixMetadata::new(ExchangeView::from(exchange));
    let kp = read_keypair_file(std::env::var("KEYPAIR")?)?;
    let owner = std::env::var("OWNER").map(|s| pk(&s)).unwrap_or(kp.pubkey());
    let lab = Lab { rpc: RpcClient::new_with_commitment(rpc_url, CommitmentConfig::confirmed()), kp, meta, owner };
    println!("authority {} trader account {}", lab.kp.pubkey(), lab.trader_account());
    let builder = PhoenixTxBuilder::new(&lab.meta);
    match args.first().map(String::as_str) {
        Some("register") => lab.send(builder.build_register_trader(lab.kp.pubkey(), 0, 0)?, "register").await?,
        Some("deposit") => {
            let usd: f64 = args[1].parse()?;
            let ixs = builder.build_deposit_funds(lab.kp.pubkey(), lab.trader_account(), usd)?;
            lab.send(ixs, "deposit").await?
        }
        Some("open") => {
            let side = if args[3] == "buy" { Side::Bid } else { Side::Ask };
            let ix = lab.order(&args[1], args[2].parse()?, side, OrderFlags::None)?;
            lab.send(vec![ix], "open").await?
        }
        Some("plan") => {
            let close_at = args.get(5).map_or(Ok(0), |a| a.parse())?;
            let ixs = lab.open_plan_ixs(&args[1], args[2].parse()?, args[3].parse()?, args[4].parse()?, close_at, None);
            lab.send(ixs, "open plan").await?;
            println!("plan {}: {}", lab.plan(), lab.status().await?);
        }
        Some("newsplan") => {
            let want = if args[3] == "yes" { 1 } else { 2 };
            let ixs = lab.open_plan_ixs(&args[1], 60, 0, 0, 0, Some((pk(&args[2]), want)));
            lab.send(ixs, "open news plan").await?;
            println!("plan {}: {}", lab.plan(), lab.status().await?);
        }
        Some("news") => {
            lab.send(vec![lab.news_ix(pk(&args[2])), lab.act_ix(&args[1])], "news exit").await?;
            println!("{}", lab.status().await?);
        }
        Some("record") => {
            lab.send(vec![lab.record_ix()], "record").await?;
            println!("{}", lab.status().await?);
        }
        Some("act") => {
            lab.send(vec![lab.act_ix(&args[1])], "act").await?;
            println!("{}", lab.status().await?);
        }
        Some("status") => println!("{}", lab.status().await?),
        Some("pos") => println!("{} base lots: {}", args[1], lab.position(&args[1]).await?),
        _ => println!("usage: register | deposit USD | open SYM LOTS buy|sell | pos SYM"),
    }
    Ok(())
}
