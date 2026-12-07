//! The same rules the on-chain program uses, exported for the browser.
#![no_std]

use standing_exit_rules::{self as rules, Reading, Rules};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}

/// Returns the reason to close (0 none, 1 time, 2 level) in the low byte and
/// the new `time_done` flag in bit 8.
#[no_mangle]
pub extern "C" fn decide(
    long: u32,
    entry_ticks: u64,
    time_periods: u32,
    level_ticks: u64,
    period: u32,
    b0: u64,
    b1: u64,
    b2: u64,
    time_done: u32,
) -> u32 {
    let r = Rules { long: long != 0, entry_ticks, start_ts: 0, period_secs: 900, time_periods, level_ticks, close_at_ts: 0 };
    let (reason, done) = rules::decide(&r, &Reading { period, buckets: [b0, b1, b2] }, time_done != 0);
    reason.map_or(0, |r| r as u32) | (done as u32) << 8
}

#[no_mangle]
pub extern "C" fn profit_threshold(long: u32, entry_ticks: u64) -> u64 {
    let r = Rules { long: long != 0, entry_ticks, start_ts: 0, period_secs: 900, time_periods: 0, level_ticks: 0, close_at_ts: 0 };
    rules::profit_threshold(&r)
}

#[no_mangle]
pub extern "C" fn close_bound(long: u32, price_ticks: u64) -> u64 {
    rules::close_bound(long != 0, price_ticks)
}
