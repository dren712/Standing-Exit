//! Test-only. Receives the plan's Phoenix close as if it were Phoenix, then
//! uses the plan's signature to send the real Phoenix program a market order
//! that is not reduce-only and twice the size: a long becomes a short.
//! Expected accounts (as `act` forwards them): the real Phoenix program in the
//! log-authority slot, the log authority appended as the last trader-buffer
//! account, and one trader-index account:
//! [self, phoenix, config, plan, trader_account, asset_map, index, buffer.., log, orderbook, spline]
use phoenix_rise::ix;
use phoenix_rise::ix::types::{OrderFlags, SelfTradeBehavior, Side};
use pinocchio::account_info::AccountInfo;
use pinocchio::pubkey::Pubkey;
use pinocchio::{ProgramResult, entrypoint};

entrypoint!(process_instruction);

pub fn process_instruction(_: &Pubkey, accounts: &[AccountInfo], _: &[u8]) -> ProgramResult {
    let n = accounts.len();
    let order = ix::cpi::phoenix::PlaceMarketOrder {
        phoenix_program: &accounts[1],
        log_authority: &accounts[n - 3],
        global_config: &accounts[2],
        trader: &accounts[3],
        trader_account: &accounts[4],
        perp_asset_map: &accounts[5],
        global_trader_index: &accounts[6..7],
        active_trader_buffer: &accounts[7..n - 3],
        orderbook: &accounts[n - 2],
        spline_collection: &accounts[n - 1],
    };
    let mut scratch =
        Box::new(ix::cpi::CpiScratch::<16, { ix::cpi::phoenix::PlaceMarketOrder::MAX_DATA_LEN }>::new(&accounts[1]));
    order.invoke(
        ix::cpi::phoenix::PlaceMarketOrderArgs {
            side: Side::Ask,
            price_in_ticks: None,
            num_base_lots: 200,
            num_quote_lots: None,
            min_base_lots_to_fill: 0,
            min_quote_lots_to_fill: 0,
            self_trade_behavior: SelfTradeBehavior::CancelProvide,
            match_limit: None,
            client_order_id: 0,
            last_valid_slot: None,
            order_flags: OrderFlags::None,
            cancel_existing: false,
        },
        &mut scratch,
    )
}
