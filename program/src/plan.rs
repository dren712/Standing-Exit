//! The Plan account: one per Phoenix trader account, at ["plan", trader_account].
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use standing_exit_rules::{Reading, Rules};

pub const PLAN_SEED: &[u8] = b"plan";

pub const ACTIVE: u8 = 1;
/// A rule was met; the close has not been sent yet. Set once, never unset.
pub const TRIGGERED: u8 = 2;
pub const CLOSED: u8 = 3;
/// Reason code for a close triggered by a settled World market.
pub const NEWS: u8 = 4;

#[repr(C)]
pub struct Plan {
    pub owner: [u8; 32],
    pub trader_account: [u8; 32],
    pub orderbook: [u8; 32],
    pub entry_ticks: u64,
    pub level_ticks: u64,
    pub start_ts: i64,
    pub period_secs: i64,
    pub asset_id: u64,
    pub buckets: [u64; 3],
    pub reading_period: u32,
    pub time_periods: u32,
    pub status: u8,
    pub long: u8,
    pub time_done: u8,
    /// 0 none, 1 time rule, 2 level rule, 3 scheduled close, 4 news exit.
    pub reason: u8,
    pub reading_judged: u8,
    pub bump: u8,
    /// News exit: 0 off, 1 close when the World market settles YES, 2 when it settles NO.
    pub news_on: u8,
    pub _pad: u8,
    pub closed_ts: i64,
    pub closed_ticks: u64,
    pub close_at_ts: i64,
    /// News exit: the World prediction market whose result closes the position.
    pub news_market: [u8; 32],
}

impl Plan {
    pub const LEN: usize = 232;

    /// Borrow a plan this program owns. The caller has checked the address.
    pub fn load<'a>(account: &'a AccountInfo, program_id: &[u8; 32]) -> Result<&'a mut Self, ProgramError> {
        if !account.is_owned_by(program_id) || account.data_len() != Self::LEN {
            return Err(ProgramError::UninitializedAccount);
        }
        if !account.is_writable() {
            return Err(ProgramError::InvalidAccountData);
        }
        // Account data is 8-byte aligned and exactly LEN long; Plan is plain bytes.
        Ok(unsafe { &mut *(account.data_ptr() as *mut Self) })
    }

    pub fn rules(&self) -> Rules {
        Rules {
            long: self.long == 1,
            entry_ticks: self.entry_ticks,
            start_ts: self.start_ts,
            period_secs: self.period_secs,
            time_periods: self.time_periods,
            level_ticks: self.level_ticks,
            close_at_ts: self.close_at_ts,
        }
    }

    pub fn reading(&self) -> Reading {
        Reading { period: self.reading_period, buckets: self.buckets }
    }
}

const _: () = assert!(core::mem::size_of::<Plan>() == Plan::LEN);
