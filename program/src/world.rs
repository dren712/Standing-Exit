//! Reads the result of a World prediction market (world.xyz) straight from its
//! account, at the fixed offsets World documents. No API, no oracle of ours.
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use crate::error::Refusal;

pub const WORLD_PROGRAM: Pubkey = pinocchio_pubkey::pubkey!("prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM");
pub const WORLD_AUTHORITY: Pubkey = pinocchio_pubkey::pubkey!("DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg");
pub const MARKET_DISCRIMINATOR: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
pub const MARKET_LEN: usize = 320;
const AUTHORITY: usize = 8;
const DETERMINED_AT_SLOT: usize = 176;
const YES_REDEMPTION_BPS: usize = 184;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Yes,
    No,
}

/// The market's settled YES payout in basis points, or `None` while it is open.
fn settlement(market: &AccountInfo) -> Result<Option<u16>, ProgramError> {
    if !market.is_owned_by(&WORLD_PROGRAM) || market.data_len() < MARKET_LEN {
        return Err(Refusal::NotWorld.into());
    }
    let data = market.try_borrow_data()?;
    if data[..8] != MARKET_DISCRIMINATOR || data[AUTHORITY..AUTHORITY + 32] != WORLD_AUTHORITY {
        return Err(Refusal::NotWorld.into());
    }
    let slot = u64::from_le_bytes(data[DETERMINED_AT_SLOT..DETERMINED_AT_SLOT + 8].try_into().unwrap());
    if slot == 0 {
        return Ok(None);
    }
    Ok(Some(u16::from_le_bytes(data[YES_REDEMPTION_BPS..YES_REDEMPTION_BPS + 2].try_into().unwrap())))
}

/// True once World has settled the market, on any result including a split one.
pub fn settled(market: &AccountInfo) -> Result<bool, ProgramError> {
    Ok(settlement(market)?.is_some())
}

/// `None` while the market is open, or if it settled to a split value (a voided event).
pub fn result(market: &AccountInfo) -> Result<Option<Outcome>, ProgramError> {
    Ok(match settlement(market)? {
        Some(10_000) => Some(Outcome::Yes),
        Some(0) => Some(Outcome::No),
        _ => None,
    })
}
