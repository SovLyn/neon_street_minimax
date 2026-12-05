//! Random easter-egg scheduler (UFO, cat, neon flash, blackout, lightning).
//!
//! Owned by the events agent. The API below is part of the contract
//! (`docs/CONTRACT.md`) - signatures must not change.

use crate::consts::*;
use crate::layout::Layout;
use crate::rng::Rng;
use crate::weather::EnvState;

/// Shortest / longest gap between two scheduled easter eggs (seconds).
const GAP_MIN: f32 = 35.0;
const GAP_MAX: f32 = 80.0;
/// Peak brightness boost of a synchronised neon flash.
const FLASH_GAIN: f32 = 1.0;
/// Neon level while the power is cut.
const BLACKOUT_LEVEL: f32 = 0.08;
/// How long the tubes stutter back on after a blackout.
const RECOVER_TIME: f32 = 0.7;
/// Lightning only happens in a real storm.
const STORM_RAIN: f32 = 0.85;

pub struct Events {
    queue: Vec<f32>,
    rng: Rng,
    /// Seconds until the next scheduled egg.
    next_in: f32,
    /// Remaining time of the synchronised neon flash.
    flash_t: f32,
    flash_dur: f32,
    /// Remaining blackout time.
    blackout_t: f32,
    /// Remaining "tubes stutter back on" time.
    recover_t: f32,
    /// Decaying lightning flash strength.
    lightning: f32,
}

/// Cheap deterministic hash used for stateless flicker patterns.
fn hash32(a: u32, b: u32) -> u32 {
    let mut h = a.wrapping_mul(0x9E37_79B9).wrapping_add(b.wrapping_mul(0x85EB_CA6B));
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h
}

impl Events {
    pub fn new(seed: u32) -> Self {
        Events {
            queue: Vec::new(),
            rng: Rng::new(seed ^ 0xE665),
            next_in: 25.0,
            flash_t: 0.0,
            flash_dur: 1.0,
            blackout_t: 0.0,
            recover_t: 0.0,
            lightning: 0.0,
        }
    }

    pub fn reset(&mut self, seed: u32) {
        *self = Events::new(seed);
    }

    pub fn update(&mut self, dt: f32, env: &EnvState, layout: &Layout) {
        let dt = if dt.is_finite() { dt.clamp(0.0, 0.1) } else { 0.0 };

        // --- effect timers ------------------------------------------------
        self.flash_t = (self.flash_t - dt).max(0.0);
        self.lightning = (self.lightning - dt * 4.0).max(0.0);
        if self.blackout_t > 0.0 {
            self.blackout_t -= dt;
            if self.blackout_t <= 0.0 {
                self.blackout_t = 0.0;
                self.recover_t = RECOVER_TIME;
            }
        } else if self.recover_t > 0.0 {
            self.recover_t = (self.recover_t - dt).max(0.0);
        }

        // --- scheduler ---------------------------------------------------
        self.next_in -= dt;
        if self.next_in <= 0.0 {
            self.next_in = self.rng.range_f32(GAP_MIN, GAP_MAX);
            // UFO / cat / synchronised flash; blackout is rarer.
            let roll = self.rng.next_f32();
            let kind = if roll < 0.34 {
                EVENT_UFO
            } else if roll < 0.68 {
                EVENT_CAT
            } else if roll < 0.92 {
                EVENT_NEON_FLASH
            } else {
                EVENT_BLACKOUT
            };
            self.trigger(kind);
        }

        // --- lightning is a weather effect, not a scheduled egg ----------
        if env.rain > STORM_RAIN && self.rng.chance(dt * 0.12) {
            self.trigger(EVENT_LIGHTNING);
        }
        let _ = layout;
    }

    /// Queue an event for the renderer. Used by the scheduler, by tests and by
    /// the debug API. Unknown kinds are ignored.
    pub fn trigger(&mut self, kind: u32) {
        if self.queue.len() / EVENT_STRIDE >= MAX_EVENTS {
            return;
        }
        let mut rec = [0.0f32; EVENT_STRIDE];
        rec[0] = kind as f32;
        match kind {
            EVENT_UFO => {
                // Cross the sky from one side of the block to the other.
                let side = if self.rng.chance(0.5) { 1.0 } else { -1.0 };
                let start_x = side * self.rng.range_f32(60.0, 110.0);
                rec[1] = start_x;
                rec[2] = self.rng.range_f32(26.0, 38.0);
                rec[3] = self.rng.range_f32(-10.0, 30.0);
                rec[4] = -start_x + self.rng.range_f32(-10.0, 10.0);
                rec[5] = self.rng.range_f32(-25.0, 10.0);
                rec[6] = self.rng.range_f32(7.0, 11.0);
                rec[7] = self.rng.next_u32() as f32;
            }
            EVENT_CAT => {
                // Sprint across the street, from the far sidewalk to the quay.
                let start_x = self.rng.range_f32(-65.0, 65.0);
                rec[1] = start_x;
                rec[2] = -12.0;
                rec[3] = start_x + self.rng.range_f32(-8.0, 8.0);
                rec[4] = 12.0;
                rec[5] = self.rng.range_f32(2.6, 3.6);
                rec[6] = self.rng.next_u32() as f32;
            }
            EVENT_NEON_FLASH => {
                rec[1] = 0.7;
                rec[2] = FLASH_GAIN;
                self.flash_t = 0.7;
                self.flash_dur = 0.7;
            }
            EVENT_LIGHTNING => {
                let intensity = self.rng.range_f32(0.7, 1.0);
                rec[1] = intensity;
                rec[2] = self.rng.range_f32(-80.0, 80.0);
                rec[3] = self.rng.range_f32(-50.0, 0.0);
                rec[4] = 0.35;
                self.lightning = intensity;
            }
            EVENT_BLACKOUT => {
                rec[1] = 2.2;
                self.blackout_t = 2.2;
                self.recover_t = 0.0;
                self.flash_t = 0.0;
            }
            _ => return,
        }
        self.queue.extend_from_slice(&rec);
    }

    /// Number of events currently waiting to be drained.
    pub fn queued(&self) -> usize {
        self.queue.len() / EVENT_STRIDE
    }

    /// Move queued events into `out` (EVENT_STRIDE floats each) and clear them.
    pub fn drain(&mut self, out: &mut Vec<f32>) {
        out.clear();
        out.extend_from_slice(&self.queue);
        self.queue.clear();
    }

    /// Global neon multiplier: > 1 during a synchronised flash, ~0.08 during a
    /// blackout (then a short stutter back on), 1 otherwise.
    pub fn neon_multiplier(&self) -> f32 {
        if self.blackout_t > 0.0 {
            return BLACKOUT_LEVEL;
        }
        if self.recover_t > 0.0 {
            // Tubes come back with a stutter.
            let cell = (self.recover_t * 30.0) as u32;
            let on = !hash32(cell, 0x5EED).is_multiple_of(3);
            return if on { 0.55 + 0.45 * (self.recover_t / RECOVER_TIME) } else { 0.15 };
        }
        if self.flash_t > 0.0 && self.flash_dur > 0.0 {
            let k = (self.flash_t / self.flash_dur).clamp(0.0, 1.0);
            return 1.0 + FLASH_GAIN * k;
        }
        1.0
    }

    /// Current lightning flash strength 0..1 (decays quickly).
    pub fn lightning_flash(&self) -> f32 {
        self.lightning.clamp(0.0, 1.0)
    }
}
