//! Integration tests for the easter-egg scheduler and the sign / lamp state
//! (`src/events.rs`, `src/fx.rs`).
//!
//! Only the public API is used, and every assertion is written against the
//! contract invariants of `docs/CONTRACT.md`, not against the exact geometry
//! of today's layout generator.

use neon_street_minimax::consts::*;
use neon_street_minimax::events::Events;
use neon_street_minimax::fx::Fx;
use neon_street_minimax::layout::{self, Layout};
use neon_street_minimax::weather::EnvState;

fn env_with(rain: f32, neon: f32, street_light: f32) -> EnvState {
    EnvState { rain, neon_level: neon, street_light, ..EnvState::default() }
}

fn drain(events: &mut Events) -> Vec<f32> {
    let mut out = Vec::new();
    events.drain(&mut out);
    out
}

// ---------------------------------------------------------------------------
// events
// ---------------------------------------------------------------------------

#[test]
fn the_scheduler_fires_and_never_overfills_the_queue() {
    let layout = layout::generate(3);
    let mut events = Events::new(3);
    let env = env_with(0.0, 1.0, 1.0);

    let mut fired = 0;
    for _ in 0..4000 {
        events.update(0.1, &env, &layout);
        assert!(events.queued() <= MAX_EVENTS, "queue overflowed");
        let out = drain(&mut events);
        assert_eq!(out.len() % EVENT_STRIDE, 0, "records must be whole");
        fired += out.len() / EVENT_STRIDE;
    }
    assert!(fired >= 3, "the scheduler never fired in 400 s ({fired})");
    // 400 s / 35 s gap would allow at most ~11 scheduled eggs.
    assert!(fired <= 14, "the scheduler fired far too often ({fired})");
}

#[test]
fn trigger_queues_a_well_formed_record_for_every_kind() {
    let mut events = Events::new(11);
    for kind in [EVENT_UFO, EVENT_CAT, EVENT_NEON_FLASH, EVENT_LIGHTNING, EVENT_BLACKOUT] {
        events.trigger(kind);
        let out = drain(&mut events);
        assert_eq!(out.len(), EVENT_STRIDE, "kind {kind} produced {out:?}");
        assert_eq!(out[0] as u32, kind);
        assert!(out.iter().all(|v| v.is_finite()), "kind {kind} has a NaN: {out:?}");
    }
}

#[test]
fn unknown_event_kinds_are_ignored() {
    let mut events = Events::new(5);
    events.trigger(999);
    assert_eq!(events.queued(), 0, "an unknown kind must not be queued");
    assert_eq!(drain(&mut events).len(), 0);
}

#[test]
fn the_ufo_path_crosses_the_block() {
    let mut events = Events::new(21);
    for _ in 0..40 {
        events.trigger(EVENT_UFO);
        let out = drain(&mut events);
        let (sx, sy, sz) = (out[1], out[2], out[3]);
        let (ex, ez) = (out[4], out[5]);
        let duration = out[6];
        assert!((26.0..=38.0).contains(&sy), "ufo height {sy}");
        assert!(sx.abs() >= 60.0 && sx.abs() <= 110.0, "ufo start x {sx}");
        assert!(ex * sx < 0.0, "the ufo must end on the other side ({sx} -> {ex})");
        assert!((7.0..=11.0).contains(&duration), "ufo duration {duration}");
        assert!(sz.is_finite() && ez.is_finite());
    }
}

#[test]
fn the_cat_runs_across_the_street() {
    let mut events = Events::new(31);
    for _ in 0..40 {
        events.trigger(EVENT_CAT);
        let out = drain(&mut events);
        let (sx, sz) = (out[1], out[2]);
        let (ex, ez) = (out[3], out[4]);
        let duration = out[5];
        assert!((sz - -12.0).abs() < 0.01, "cat must start on the far sidewalk ({sz})");
        assert!((ez - 12.0).abs() < 0.01, "cat must end at the quay ({ez})");
        assert!((ex - sx).abs() <= 8.5, "cat drifted too far ({sx} -> {ex})");
        assert!((2.6..=3.6).contains(&duration), "cat duration {duration}");
    }
}

#[test]
fn the_neon_flash_boosts_and_the_blackout_darkens() {
    let layout = layout::generate(7);
    let env = env_with(0.0, 1.0, 1.0);
    let mut events = Events::new(7);
    assert!((events.neon_multiplier() - 1.0).abs() < 1e-6, "idle multiplier");

    events.trigger(EVENT_NEON_FLASH);
    let peak = events.neon_multiplier();
    assert!(peak > 1.2, "flash multiplier {peak}");
    for _ in 0..20 {
        events.update(0.1, &env, &layout);
    }
    assert!((events.neon_multiplier() - 1.0).abs() < 1e-6, "flash must decay back to 1");

    events.trigger(EVENT_BLACKOUT);
    assert!(events.neon_multiplier() < 0.15, "blackout multiplier {}", events.neon_multiplier());
    for _ in 0..40 {
        events.update(0.1, &env, &layout);
    }
    assert!((events.neon_multiplier() - 1.0).abs() < 1e-6, "power must come back");
}

#[test]
fn lightning_only_happens_in_a_storm_and_decays() {
    let layout = layout::generate(9);
    let dry = env_with(0.2, 1.0, 1.0);
    let storm = env_with(1.0, 1.0, 1.0);

    let mut events = Events::new(9);
    let mut strikes = 0;
    for _ in 0..600 {
        events.update(0.1, &dry, &layout);
        let out = drain(&mut events);
        for rec in out.chunks_exact(EVENT_STRIDE) {
            if rec[0] as u32 == EVENT_LIGHTNING {
                strikes += 1;
            }
        }
    }
    assert_eq!(strikes, 0, "lightning in dry weather");

    let mut events = Events::new(9);
    let mut storm_strikes = 0;
    for _ in 0..3000 {
        events.update(0.1, &storm, &layout);
        let out = drain(&mut events);
        for rec in out.chunks_exact(EVENT_STRIDE) {
            if rec[0] as u32 == EVENT_LIGHTNING {
                storm_strikes += 1;
                assert!((0.7..=1.0).contains(&rec[1]), "strike intensity {}", rec[1]);
            }
        }
    }
    assert!(storm_strikes > 0, "no lightning in a storm");

    events.trigger(EVENT_LIGHTNING);
    assert!(events.lightning_flash() > 0.5);
    for _ in 0..10 {
        events.update(0.1, &dry, &layout);
    }
    assert!(events.lightning_flash() <= 0.001, "lightning must decay");
}

#[test]
fn events_are_deterministic_for_a_seed() {
    let layout = layout::generate(13);
    let env = env_with(1.0, 1.0, 1.0);
    let run = |seed: u32| -> Vec<f32> {
        let mut events = Events::new(seed);
        let mut all = Vec::new();
        for _ in 0..2000 {
            events.update(0.1, &env, &layout);
            all.extend_from_slice(&drain(&mut events));
        }
        all
    };
    assert_eq!(run(13), run(13), "same seed must replay identically");
    assert_ne!(run(13), run(14), "different seeds must differ");
}

// ---------------------------------------------------------------------------
// fx
// ---------------------------------------------------------------------------

#[test]
fn sign_and_lamp_records_are_well_formed() {
    let layout = layout::generate(17);
    let mut fx = Fx::new(&layout, 17);
    let env = env_with(0.0, 1.0, 1.0);

    for _ in 0..50 {
        fx.update(0.05, &env, &Events::new(17));
        let mut signs = Vec::new();
        fx.write_signs(&mut signs);
        assert_eq!(signs.len(), layout.signs.len() * SIGN_STATE_STRIDE);
        assert!(signs.iter().all(|v| v.is_finite()));
        for rec in signs.chunks_exact(SIGN_STATE_STRIDE) {
            assert!((0.0..=2.0).contains(&rec[SIGN_STATE_INTENSITY]), "intensity {}", rec[0]);
            assert!((0.0..=1.0).contains(&rec[SIGN_STATE_GLITCH]), "glitch {}", rec[1]);
        }
        let mut lamps = Vec::new();
        fx.write_lamps(&mut lamps);
        assert_eq!(lamps.len(), layout.lamps.len() * LAMP_STATE_STRIDE);
        for rec in lamps.chunks_exact(LAMP_STATE_STRIDE) {
            assert!(rec[LAMP_STATE_ON] == 0.0 || rec[LAMP_STATE_ON] == 1.0);
            assert!((0.0..=1.0).contains(&rec[LAMP_STATE_INTENSITY]));
        }
    }
}

#[test]
fn signs_are_brighter_at_night_than_at_noon() {
    let layout = layout::generate(19);
    let mut fx = Fx::new(&layout, 19);
    let events = Events::new(19);

    let mean = |fx: &mut Fx, neon: f32| -> f32 {
        fx.update(0.05, &env_with(0.0, neon, neon), &events);
        let mut out = Vec::new();
        fx.write_signs(&mut out);
        let n = out.len() / SIGN_STATE_STRIDE;
        if n == 0 {
            return 0.0;
        }
        out.chunks_exact(SIGN_STATE_STRIDE).map(|r| r[SIGN_STATE_INTENSITY]).sum::<f32>() / n as f32
    };
    let night = mean(&mut fx, 1.0);
    let noon = mean(&mut fx, 0.0);
    assert!(night > noon * 1.5, "night {night} vs noon {noon}");
    assert!(noon > 0.05, "signs must stay faintly visible in daylight ({noon})");
}

#[test]
fn clicking_a_sign_glitches_only_that_sign() {
    let layout = layout::generate(23);
    let mut fx = Fx::new(&layout, 23);
    let events = Events::new(23);
    let env = env_with(0.0, 1.0, 1.0);
    fx.update(0.05, &env, &events);

    assert!(!layout.signs.is_empty(), "the layout must have signs for this test");
    let target = layout.signs[0].id;
    fx.click_sign(target);
    fx.update(0.05, &env, &events);

    let mut out = Vec::new();
    fx.write_signs(&mut out);
    for (i, rec) in out.chunks_exact(SIGN_STATE_STRIDE).enumerate() {
        let expected = if layout.signs[i].id == target { 1.0 } else { 0.0 };
        assert!(
            (rec[SIGN_STATE_GLITCH] - expected).abs() < 0.2,
            "sign {} glitch {} (expected ~{expected})",
            layout.signs[i].id,
            rec[SIGN_STATE_GLITCH]
        );
    }

    // The glitch decays within a couple of seconds.
    for _ in 0..40 {
        fx.update(0.05, &env, &events);
    }
    fx.write_signs(&mut out);
    let glitch = out.chunks_exact(SIGN_STATE_STRIDE).map(|r| r[SIGN_STATE_GLITCH]).fold(0.0f32, f32::max);
    assert!(glitch <= 0.001, "glitch did not decay ({glitch})");
}

#[test]
fn clicking_an_unknown_sign_or_lamp_is_a_no_op() {
    let layout = layout::generate(29);
    let mut fx = Fx::new(&layout, 29);
    let events = Events::new(29);
    let env = env_with(0.0, 1.0, 1.0);

    fx.click_sign(u32::MAX);
    fx.click_lamp(u32::MAX);
    fx.update(0.05, &env, &events);

    let mut out = Vec::new();
    fx.write_signs(&mut out);
    assert!(out.iter().all(|v| v.is_finite()));
    fx.write_lamps(&mut out);
    assert_eq!(out.len(), layout.lamps.len() * LAMP_STATE_STRIDE);
}

#[test]
fn lamps_follow_the_environment_until_they_are_clicked() {
    let layout = layout::generate(31);
    assert!(!layout.lamps.is_empty(), "the layout must have lamps for this test");
    let mut fx = Fx::new(&layout, 31);
    let events = Events::new(31);

    let lamp_on = |fx: &mut Fx, env: &EnvState, id: usize| -> bool {
        fx.update(0.05, env, &events);
        let mut out = Vec::new();
        fx.write_lamps(&mut out);
        out[id * LAMP_STATE_STRIDE + LAMP_STATE_ON] > 0.5
    };

    let night = env_with(0.0, 1.0, 1.0);
    let noon = env_with(0.0, 0.0, 0.0);
    assert!(lamp_on(&mut fx, &night, 0), "lamps must be on at night");
    assert!(!lamp_on(&mut fx, &noon, 0), "lamps must be off in daylight");

    // A click overrides the environment and survives many updates.
    fx.click_lamp(0);
    assert!(lamp_on(&mut fx, &noon, 0), "a clicked lamp must stay on in daylight");
    for _ in 0..20 {
        fx.update(0.05, &noon, &events);
    }
    assert!(lamp_on(&mut fx, &noon, 0), "the manual override must persist");
    fx.click_lamp(0);
    assert!(!lamp_on(&mut fx, &night, 0), "a second click switches it off again");
}

#[test]
fn an_empty_layout_and_degenerate_steps_never_panic() {
    let empty = Layout::default();
    let mut fx = Fx::new(&empty, 41);
    let events = Events::new(41);
    for dt in [0.0, 0.1, f32::NAN] {
        fx.update(dt, &env_with(0.0, 1.0, 1.0), &events);
        fx.click_sign(0);
        fx.click_lamp(0);
        let mut out = Vec::new();
        fx.write_signs(&mut out);
        assert!(out.is_empty());
        fx.write_lamps(&mut out);
        assert!(out.is_empty());
    }

    let mut events = Events::new(41);
    for dt in [0.0, 0.1, f32::NAN] {
        events.update(dt, &env_with(1.0, 1.0, 1.0), &empty);
        assert!(events.neon_multiplier().is_finite());
        assert!(events.lightning_flash().is_finite());
    }
}

#[test]
fn fx_is_deterministic_for_a_seed() {
    let layout = layout::generate(43);
    let run = |seed: u32| -> Vec<f32> {
        let mut fx = Fx::new(&layout, seed);
        let events = Events::new(seed);
        let env = env_with(0.5, 0.8, 0.9);
        let mut all = Vec::new();
        for i in 0..200 {
            if i % 20 == 0 {
                fx.click_sign(0);
                fx.click_lamp(0);
            }
            fx.update(0.05, &env, &events);
            let mut out = Vec::new();
            fx.write_signs(&mut out);
            all.extend_from_slice(&out);
            fx.write_lamps(&mut out);
            all.extend_from_slice(&out);
        }
        all
    };
    assert_eq!(run(43), run(43));
}
