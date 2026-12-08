//! Standing Exit: exit rules for one Phoenix position, kept by a program that
//! can only close it.
//!
//! The owner's wallet makes this program's plan address the position
//! authority of one Phoenix trader account. From then on anyone may call
//! `record` and `act`; neither takes a price, a size or a side from the
//! caller. The single order this program can send is reduce-only and sized to
//! the whole position, so it cannot open or add to a trade, and it never
//! touches collateral.
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{AccountMeta, Instruction, Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::clock::Clock;
use pinocchio::sysvars::rent::Rent;
use pinocchio::{ProgramResult, entrypoint, msg};
use standing_exit_rules as rules;

pub mod error;
pub mod phoenix;
pub mod plan;
pub mod world;

use error::Refusal;
use plan::{ACTIVE, CLOSED, PLAN_SEED, Plan, TRIGGERED};

pinocchio_pubkey::declare_id!("2EDYFWLbhBtqVmE3F9qaMUh44fw1La9HeCCkbftRZ5vQ");

entrypoint!(process_instruction);

pub const OPEN: u8 = 0;
pub const RECORD: u8 = 1;
pub const ACT: u8 = 2;
pub const END: u8 = 3;
pub const TIDY: u8 = 4;
pub const NEWS: u8 = 5;

const SYSTEM_PROGRAM: Pubkey = [0; 32];
const MIN_PERIOD_SECS: u32 = 60;

pub fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match data.split_first() {
        Some((&OPEN, rest)) => open(program_id, accounts, rest),
        Some((&RECORD, [])) => record(program_id, accounts),
        Some((&ACT, [index, buffer])) => act(program_id, accounts, *index as usize, *buffer as usize),
        Some((&END, [])) => end(program_id, accounts),
        Some((&TIDY, [])) => tidy(program_id, accounts),
        Some((&NEWS, [])) => news(program_id, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn plan_bump(program_id: &Pubkey, plan: &AccountInfo, trader_account: &Pubkey) -> Result<u8, ProgramError> {
    let (expected, bump) = find_program_address(&[PLAN_SEED, trader_account], program_id);
    if plan.key() == &expected { Ok(bump) } else { Err(ProgramError::InvalidSeeds) }
}

/// Owner only. Stores the rules for the position this trader account holds now.
/// Data: period seconds (u32), time-rule periods (u32, 0 = off), level in ticks (u64, 0 = off),
/// scheduled close unix time (i64, 0 = off). Optionally a news exit: World market address (32 bytes)
/// and the result that closes (1 = YES, 2 = NO); the market must not have settled yet, on any
/// result (a market already settled to a split value could never close the position).
fn open(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (accounts, news_account) = match accounts {
        [a @ .., m] if accounts.len() == 7 => (a, Some(m)),
        a => (a, None),
    };
    let [owner, plan, trader_account, asset_map, orderbook, system] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let (data, news_on) = match (data.len(), news_account) {
        (24, None) => (data, 0),
        (57, Some(m)) if matches!(data[56], 1 | 2) && m.key().as_ref() == &data[24..56] => (&data[..24], data[56]),
        _ => return Err(ProgramError::InvalidInstructionData),
    };
    if let Some(m) = news_account {
        if world::settled(m)? {
            return Err(Refusal::BadSettings.into());
        }
    }
    let data = <[u8; 24]>::try_from(data).unwrap();
    let period_secs = u32::from_le_bytes(data[..4].try_into().unwrap());
    let time_periods = u32::from_le_bytes(data[4..8].try_into().unwrap());
    let level_ticks = u64::from_le_bytes(data[8..16].try_into().unwrap());
    let close_at_ts = i64::from_le_bytes(data[16..].try_into().unwrap());
    let bump = plan_bump(program_id, plan, trader_account.key())?;
    let clock = Clock::get()?;
    let market = phoenix::read_market(asset_map, orderbook.key(), &clock)?;
    let (wallet, lots, swap_locked) = phoenix::read_position(trader_account, market.asset_id)?;
    if !owner.is_signer() || owner.key() != &wallet {
        return Err(Refusal::NotOwner.into());
    }
    if lots == 0 {
        return Err(Refusal::NoPosition.into());
    }
    // The owner must first switch off Phoenix's position-authority swap
    // (`SwapNative` signed by the position authority), so the plan can never
    // swap the trader's collateral; it can only send the reduce-only close.
    if !swap_locked {
        return Err(Refusal::SwapNotLocked.into());
    }
    let long = lots > 0;
    let level_on_losing_side =
        level_ticks == 0 || if long { level_ticks < market.mark_ticks } else { level_ticks > market.mark_ticks };
    let no_rule = time_periods == 0 && level_ticks == 0 && close_at_ts == 0 && news_on == 0;
    let schedule_passed = close_at_ts != 0 && close_at_ts <= clock.unix_timestamp;
    if period_secs < MIN_PERIOD_SECS || no_rule || !level_on_losing_side || schedule_passed {
        return Err(Refusal::BadSettings.into());
    }
    create_plan_account(program_id, owner, plan, system, trader_account.key(), bump)?;
    let state = Plan::load(plan, program_id)?;
    state.owner = wallet;
    state.trader_account = *trader_account.key();
    state.orderbook = *orderbook.key();
    state.entry_ticks = market.mark_ticks;
    state.level_ticks = level_ticks;
    state.start_ts = clock.unix_timestamp;
    state.period_secs = period_secs as i64;
    state.asset_id = market.asset_id;
    state.time_periods = time_periods;
    state.close_at_ts = close_at_ts;
    state.status = ACTIVE;
    state.long = long as u8;
    state.bump = bump;
    if let Some(m) = news_account {
        state.news_on = news_on;
        state.news_market = *m.key();
    }
    msg!("standing-exit: plan opened");
    Ok(())
}

fn create_plan_account(
    program_id: &Pubkey,
    payer: &AccountInfo,
    plan: &AccountInfo,
    system: &AccountInfo,
    trader_account: &Pubkey,
    bump: u8,
) -> ProgramResult {
    if system.key() != &SYSTEM_PROGRAM || !plan.data_is_empty() || !plan.is_owned_by(&SYSTEM_PROGRAM) {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    let bump = [bump];
    let seeds = [Seed::from(PLAN_SEED), Seed::from(trader_account.as_ref()), Seed::from(&bump)];
    let signer = [Signer::from(&seeds)];
    let call = |data: &[u8], accounts: &[AccountMeta], infos: &[&AccountInfo; 2]| {
        let ix = Instruction { program_id: &SYSTEM_PROGRAM, accounts, data };
        pinocchio::cpi::invoke_signed(&ix, infos, &signer)
    };
    // Transfer, allocate, assign: works even if someone sent lamports to the address first.
    let short = Rent::get()?.minimum_balance(Plan::LEN).saturating_sub(plan.lamports());
    if short > 0 {
        let mut data = [0u8; 12];
        data[..4].copy_from_slice(&2u32.to_le_bytes());
        data[4..].copy_from_slice(&short.to_le_bytes());
        call(&data, &[AccountMeta::writable_signer(payer.key()), AccountMeta::writable(plan.key())], &[payer, plan])?;
    }
    let mut data = [0u8; 12];
    data[..4].copy_from_slice(&8u32.to_le_bytes());
    data[4..].copy_from_slice(&(Plan::LEN as u64).to_le_bytes());
    call(&data, &[AccountMeta::writable_signer(plan.key())], &[plan, plan])?;
    let mut data = [0u8; 36];
    data[..4].copy_from_slice(&1u32.to_le_bytes());
    data[4..].copy_from_slice(program_id);
    call(&data, &[AccountMeta::writable_signer(plan.key())], &[plan, plan])
}

/// Judge the stored reading once it can no longer change. A met rule is
/// remembered here, so a later reading cannot erase it.
fn settle(state: &mut Plan, now: i64) {
    let (plan_rules, reading) = (state.rules(), state.reading());
    if state.status == ACTIVE && rules::scheduled_due(&plan_rules, now) {
        state.status = TRIGGERED;
        state.reason = rules::Reason::Scheduled as u8;
        msg!("standing-exit: scheduled close time reached");
        return;
    }
    if state.status != ACTIVE || state.reading_judged == 1 || !rules::is_final(&plan_rules, &reading, now) {
        return;
    }
    let (reason, time_done) = rules::decide(&plan_rules, &reading, state.time_done == 1);
    state.time_done = time_done as u8;
    state.reading_judged = 1;
    if let Some(reason) = reason {
        state.status = TRIGGERED;
        state.reason = reason as u8;
        msg!(match reason {
            rules::Reason::Time => "standing-exit: time rule met",
            rules::Reason::Level => "standing-exit: level rule met",
            rules::Reason::Scheduled => "standing-exit: scheduled close time reached",
        });
    }
}

/// Anyone. Stores Phoenix's price for the current 10-second slice of the
/// 30 seconds after a period ends. The caller supplies nothing.
fn record(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [plan, asset_map] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let state = Plan::load(plan, program_id)?;
    plan_bump_matches(program_id, plan, state)?;
    let clock = Clock::get()?;
    settle(state, clock.unix_timestamp);
    if state.status != ACTIVE {
        return if state.status == TRIGGERED { Ok(()) } else { Err(Refusal::NotActive.into()) };
    }
    let Some((period, bucket)) = rules::reading_slot(&state.rules(), clock.unix_timestamp) else {
        return Err(Refusal::NotReadingTime.into());
    };
    if state.reading_period != period {
        state.reading_period = period;
        state.buckets = [0; 3];
        state.reading_judged = 0;
    }
    if state.buckets[bucket] != 0 {
        return Err(Refusal::AlreadyRead.into());
    }
    let orderbook = state.orderbook;
    state.buckets[bucket] = phoenix::read_market(asset_map, &orderbook, &clock)?.mark_ticks;
    settle(state, clock.unix_timestamp);
    Ok(())
}

fn plan_bump_matches(program_id: &Pubkey, plan: &AccountInfo, state: &Plan) -> ProgramResult {
    let bump = [state.bump];
    let expected = pinocchio::pubkey::create_program_address(&[PLAN_SEED, &state.trader_account, &bump], program_id)?;
    if plan.key() == &expected { Ok(()) } else { Err(ProgramError::InvalidSeeds) }
}

/// Anyone. If a rule has been met, closes the whole position with one
/// reduce-only order signed by the plan. The two data bytes only say how many
/// of Phoenix's index accounts follow; nothing about the order comes from the caller.
fn act(program_id: &Pubkey, accounts: &[AccountInfo], index: usize, buffer: usize) -> ProgramResult {
    const FIXED: usize = 8;
    if accounts.len() != FIXED + index + buffer {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let [plan, phoenix_program, log, config, trader_account, asset_map, orderbook, spline] = &accounts[..FIXED]
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let state = Plan::load(plan, program_id)?;
    plan_bump_matches(program_id, plan, state)?;
    if trader_account.key() != &state.trader_account {
        return Err(ProgramError::InvalidSeeds);
    }
    if orderbook.key() != &state.orderbook {
        return Err(Refusal::WrongMarket.into());
    }
    let clock = Clock::get()?;
    settle(state, clock.unix_timestamp);
    match state.status {
        TRIGGERED => {}
        ACTIVE => return Err(Refusal::RuleNotMet.into()),
        _ => return Err(Refusal::NotActive.into()),
    }
    let market = phoenix::read_market(asset_map, &state.orderbook, &clock)?;
    let (_, lots, _) = phoenix::read_position(trader_account, state.asset_id)?;
    // A position that is already flat, or has flipped side, is not ours to trade.
    if lots != 0 && (lots > 0) == (state.long == 1) {
        let bump = [state.bump];
        let seeds = [Seed::from(PLAN_SEED), Seed::from(state.trader_account.as_ref()), Seed::from(&bump)];
        let close = phoenix::CloseAccounts {
            plan,
            phoenix: phoenix_program,
            log,
            config,
            trader_account,
            asset_map,
            orderbook,
            spline,
            trader_index: &accounts[FIXED..FIXED + index],
            trader_buffer: &accounts[FIXED + index..],
        };
        let bound = rules::close_bound(lots > 0, market.mark_ticks);
        phoenix::close_position(&close, lots, bound, &[Signer::from(&seeds)])?;
        let (_, left, _) = phoenix::read_position(trader_account, state.asset_id)?;
        if left != 0 {
            // Partly filled inside the price bound: stay triggered so `act` can finish it.
            msg!("standing-exit: partly closed");
            return Ok(());
        }
    }
    state.status = CLOSED;
    state.closed_ts = clock.unix_timestamp;
    state.closed_ticks = market.mark_ticks;
    msg!("standing-exit: position closed");
    Ok(())
}

/// Anyone. Marks the plan triggered once its World market has settled on the
/// result the owner chose. The caller passes only the market account, which
/// must be the stored one, owned by World's program and World's authority.
fn news(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [plan, market] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let state = Plan::load(plan, program_id)?;
    plan_bump_matches(program_id, plan, state)?;
    if state.news_on == 0 || market.key() != &state.news_market {
        return Err(Refusal::WrongMarket.into());
    }
    match state.status {
        ACTIVE => {}
        TRIGGERED => return Ok(()),
        _ => return Err(Refusal::NotActive.into()),
    }
    let wanted = if state.news_on == 1 { world::Outcome::Yes } else { world::Outcome::No };
    if world::result(market)? != Some(wanted) {
        return Err(Refusal::RuleNotMet.into());
    }
    state.status = TRIGGERED;
    state.reason = plan::NEWS;
    msg!("standing-exit: news exit, World market settled");
    Ok(())
}

/// Owner only, at any time. Deletes the plan and returns its rent. The owner
/// takes position authority back from Phoenix with their own wallet.
fn end(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [owner, plan] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let state = Plan::load(plan, program_id)?;
    if !owner.is_signer() || owner.key() != &state.owner {
        return Err(Refusal::NotOwner.into());
    }
    *owner.try_borrow_mut_lamports()? += plan.lamports();
    *plan.try_borrow_mut_lamports()? = 0;
    plan.close()
}

/// Anyone, after the plan has closed the position. Cancels the owner's backup
/// stop so it cannot fire on a later trade; its rent goes back to the owner.
fn tidy(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [plan, phoenix_program, log, config, owner, trader_account, stop, system] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let state = Plan::load(plan, program_id)?;
    plan_bump_matches(program_id, plan, state)?;
    if trader_account.key() != &state.trader_account {
        return Err(ProgramError::InvalidSeeds);
    }
    if owner.key() != &state.owner {
        return Err(Refusal::NotOwner.into());
    }
    if state.status != CLOSED {
        return Err(Refusal::RuleNotMet.into());
    }
    // Only the stop in this plan's market: the plan's authority covers the whole
    // trader account, so any other stop of the owner's must stay untouched.
    if stop.key() != &phoenix::stop_loss_address(&state.trader_account, state.asset_id) {
        return Err(Refusal::WrongMarket.into());
    }
    let bump = [state.bump];
    let seeds = [Seed::from(PLAN_SEED), Seed::from(state.trader_account.as_ref()), Seed::from(&bump)];
    let cancel =
        phoenix::CancelStopAccounts { plan, phoenix: phoenix_program, log, config, owner, trader_account, stop, system };
    phoenix::cancel_backup_stop(&cancel, state.long == 1, &[Signer::from(&seeds)])
}
