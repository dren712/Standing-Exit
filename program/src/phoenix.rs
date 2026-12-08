//! Everything read from, or sent to, Phoenix.
use phoenix_rise::accounts::perp_asset_map::PerpAssetMap;
use phoenix_rise::accounts::trader::Trader;
use phoenix_rise::ix;
use phoenix_rise::ix::types::{Direction, OrderFlags, SelfTradeBehavior, Side};
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::Signer;
use pinocchio::program_error::ProgramError;
use pinocchio::sysvars::clock::Clock;

use crate::error::Refusal;

/// A price older than this many slots (about 10 seconds) is not used.
pub const MAX_PRICE_AGE_SLOTS: u64 = 25;

pub struct Market {
    pub asset_id: u64,
    pub mark_ticks: u64,
}

fn phoenix_owned(account: &AccountInfo) -> Result<(), ProgramError> {
    if account.is_owned_by(&ix::constants::PHOENIX_PROGRAM_ID.to_bytes()) {
        Ok(())
    } else {
        Err(Refusal::NotPhoenix.into())
    }
}

/// Phoenix's own price for the market whose order book is `orderbook`.
pub fn read_market(asset_map: &AccountInfo, orderbook: &[u8; 32], clock: &Clock) -> Result<Market, ProgramError> {
    phoenix_owned(asset_map)?;
    let data = asset_map.try_borrow_data()?;
    let map = PerpAssetMap::try_from_account_bytes(&data).map_err(|_| Refusal::NotPhoenix)?;
    for entry in map.iter() {
        let meta = entry.map_err(|_| Refusal::NotPhoenix)?.metadata;
        if !meta.is_perp() || &meta.static_market_params().market_account != orderbook {
            continue;
        }
        let mark = meta.oracle_price().mark_price.price;
        if clock.slot.saturating_sub(mark.slot) > MAX_PRICE_AGE_SLOTS {
            return Err(Refusal::StalePrice.into());
        }
        return Ok(Market { asset_id: meta.static_market_params().asset_id() as u64, mark_ticks: mark.ticks.as_inner() });
    }
    Err(Refusal::WrongMarket.into())
}

/// The wallet that owns a Phoenix trader account, and its position in one market.
pub fn read_position(trader_account: &AccountInfo, asset_id: u64) -> Result<([u8; 32], i64, bool), ProgramError> {
    phoenix_owned(trader_account)?;
    let data = trader_account.try_borrow_data()?;
    let trader = Trader::try_from_account_bytes(&data).map_err(|_| Refusal::NotPhoenix)?;
    let lots = trader
        .positions()
        .find(|(id, _)| *id == asset_id)
        .map_or(0, |(_, position)| position.base_lot_position().as_inner());
    let header = trader.header();
    Ok((*header.authority(), lots, header.disable_position_authority_swap()))
}

/// The program the plan signs for must be Phoenix itself. The plan's signature
/// carries through a CPI, so any other program could use it to place orders
/// that are not reduce-only on the trader account.
fn require_phoenix_program(program: &AccountInfo) -> Result<(), ProgramError> {
    if program.key() == &ix::constants::PHOENIX_PROGRAM_ID.to_bytes() {
        Ok(())
    } else {
        Err(Refusal::NotPhoenix.into())
    }
}

pub struct CloseAccounts<'a> {
    pub plan: &'a AccountInfo,
    pub phoenix: &'a AccountInfo,
    pub log: &'a AccountInfo,
    pub config: &'a AccountInfo,
    pub trader_account: &'a AccountInfo,
    pub asset_map: &'a AccountInfo,
    pub orderbook: &'a AccountInfo,
    pub spline: &'a AccountInfo,
    pub trader_index: &'a [AccountInfo],
    pub trader_buffer: &'a [AccountInfo],
}

/// The only order this program can send: reduce-only, for the whole position.
pub fn close_position(a: &CloseAccounts, lots: i64, bound_ticks: u64, signer: &[Signer]) -> Result<(), ProgramError> {
    require_phoenix_program(a.phoenix)?;
    let order = ix::cpi::phoenix::PlaceMarketOrder {
        phoenix_program: a.phoenix,
        log_authority: a.log,
        global_config: a.config,
        trader: a.plan,
        trader_account: a.trader_account,
        perp_asset_map: a.asset_map,
        global_trader_index: a.trader_index,
        active_trader_buffer: a.trader_buffer,
        orderbook: a.orderbook,
        spline_collection: a.spline,
    };
    let mut scratch =
        ix::cpi::CpiScratch::<64, { ix::cpi::phoenix::PlaceMarketOrder::MAX_DATA_LEN }>::new(a.phoenix);
    order.invoke_signed(
        ix::cpi::phoenix::PlaceMarketOrderArgs {
            side: if lots > 0 { Side::Ask } else { Side::Bid },
            price_in_ticks: Some(bound_ticks),
            num_base_lots: lots.unsigned_abs(),
            num_quote_lots: None,
            min_base_lots_to_fill: 0,
            min_quote_lots_to_fill: 0,
            self_trade_behavior: SelfTradeBehavior::CancelProvide,
            match_limit: None,
            client_order_id: 0,
            last_valid_slot: None,
            order_flags: OrderFlags::ReduceOnly,
            cancel_existing: false,
        },
        signer,
        &mut scratch,
    )
}

/// Phoenix's stop-loss address for one market of a trader account:
/// `["stoploss", trader_account, asset_id]` under Phoenix's program.
pub fn stop_loss_address(trader_account: &[u8; 32], asset_id: u64) -> [u8; 32] {
    let phoenix = ix::constants::PHOENIX_PROGRAM_ID.to_bytes();
    pinocchio::pubkey::find_program_address(&[b"stoploss", trader_account, &asset_id.to_le_bytes()], &phoenix).0
}

pub struct CancelStopAccounts<'a> {
    pub plan: &'a AccountInfo,
    pub phoenix: &'a AccountInfo,
    pub log: &'a AccountInfo,
    pub config: &'a AccountInfo,
    pub owner: &'a AccountInfo,
    pub trader_account: &'a AccountInfo,
    pub stop: &'a AccountInfo,
    pub system: &'a AccountInfo,
}

/// Cancel the owner's backup stop once the plan has closed the position.
/// Phoenix returns the stop's rent to the owner.
pub fn cancel_backup_stop(a: &CancelStopAccounts, long: bool, signer: &[Signer]) -> Result<(), ProgramError> {
    require_phoenix_program(a.phoenix)?;
    let cancel = ix::cpi::phoenix::CancelStopLoss {
        phoenix_program: a.phoenix,
        log_authority: a.log,
        global_config: a.config,
        funder: a.owner,
        trader_account: a.trader_account,
        position_authority: a.plan,
        stop_loss_account: a.stop,
        system_program: a.system,
    };
    let mut scratch = ix::cpi::CpiScratch::<
        { ix::cpi::phoenix::CancelStopLoss::ACCOUNT_COUNT },
        { ix::cpi::phoenix::CancelStopLoss::DATA_LEN },
    >::new(a.phoenix);
    let execution_direction = if long { Direction::LessThan } else { Direction::GreaterThan };
    cancel.invoke_signed(ix::cpi::phoenix::CancelStopLossArgs { execution_direction }, signer, &mut scratch)
}
