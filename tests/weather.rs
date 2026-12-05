//! Integration tests for the weather module (R4).
//!
//! Only the public API of `neon_street_minimax::weather` is used.

use neon_street_minimax::consts::*;
use neon_street_minimax::weather::{Env, EnvState, Rain, Water, DAY_LENGTH_SECONDS};

fn env_state(rain: f32, snow: f32) -> EnvState {
    EnvState { rain, snow, ..EnvState::default() }
}

fn all_finite(v: &[f32]) -> bool {
    v.iter().all(|f| f.is_finite())
}

// ---------------------------------------------------------------------------
// time of day
// ---------------------------------------------------------------------------

#[test]
fn day_factor_is_high_at_noon_and_zero_at_midnight() {
    let mut env = Env::new(1);
    env.set_auto_cycle(false);

    env.set_time(12.0);
    let noon = env.state();
    env.set_time(0.0);
    let midnight = env.state();

    assert!(noon.day_factor > 0.95, "noon day_factor = {}", noon.day_factor);
    assert!(midnight.day_factor < 0.05, "midnight day_factor = {}", midnight.day_factor);
    assert!(noon.day_factor > midnight.day_factor + 0.5);
}

#[test]
fn neon_is_brighter_at_midnight_than_at_noon() {
    let mut env = Env::new(1);
    env.set_auto_cycle(false);

    env.set_time(0.0);
    let midnight = env.state();
    env.set_time(12.0);
    let noon = env.state();

    assert!(
        midnight.neon_level > noon.neon_level,
        "midnight {} vs noon {}",
        midnight.neon_level,
        noon.neon_level
    );
    assert!(noon.neon_level >= 0.1, "neon must never be fully dark in daylight");
    assert!(midnight.neon_level > 0.8, "neon should peak at night");
}

#[test]
fn window_lights_and_street_lights_follow_the_clock() {
    let mut env = Env::new(1);
    env.set_auto_cycle(false);

    env.set_time(3.0);
    let deep_night = env.state();
    env.set_time(21.0);
    let evening = env.state();
    env.set_time(12.0);
    let noon = env.state();

    assert!(evening.window_lit > deep_night.window_lit, "evening windows should be lit");
    assert!(deep_night.window_lit < 0.3, "03:00 should be dark inside");
    assert!(noon.window_lit < 0.3, "daytime windows should be mostly dark");
    assert!(noon.street_light < 0.1, "street lamps off at noon");
    assert!(deep_night.street_light > 0.9, "street lamps on at night");
}

#[test]
fn traffic_and_pedestrian_density_have_rush_hours_and_never_hit_zero() {
    let mut env = Env::new(1);
    env.set_auto_cycle(false);

    env.set_time(3.0);
    let quiet = env.state();
    env.set_time(8.0);
    let morning = env.state();
    env.set_time(18.5);
    let evening = env.state();

    assert!(morning.traffic_density > quiet.traffic_density + 0.3, "08:00 is rush hour");
    assert!(evening.traffic_density > quiet.traffic_density + 0.3, "18:30 is rush hour");
    assert!(quiet.traffic_density >= 0.05, "traffic must never be zero");
    assert!(quiet.ped_density >= 0.05, "pedestrians must never be zero");
    assert!(evening.ped_density > quiet.ped_density, "evening is busier than 03:00");
}

#[test]
fn derived_curves_are_continuous_over_the_whole_day() {
    let mut env = Env::new(1);
    env.set_auto_cycle(false);

    env.set_time(0.0);
    let mut prev = env.state();
    let mut max_step = 0.0f32;
    let mut i = 1;
    while i <= 2400 {
        let t = i as f32 * 0.01;
        env.set_time(t);
        let s = env.state();
        let d = (s.day_factor - prev.day_factor).abs()
            .max((s.neon_level - prev.neon_level).abs())
            .max((s.window_lit - prev.window_lit).abs())
            .max((s.traffic_density - prev.traffic_density).abs())
            .max((s.ped_density - prev.ped_density).abs())
            .max((s.street_light - prev.street_light).abs());
        max_step = max_step.max(d);
        prev = s;
        i += 1;
    }
    assert!(max_step < 0.02, "curves jumped by {} over 0.01 h", max_step);

    // The wrap at midnight must be seamless as well.
    env.set_time(0.0);
    let a = env.state();
    env.set_time(24.0);
    let b = env.state();
    assert!((a.day_factor - b.day_factor).abs() < 1e-5);
    assert!((a.neon_level - b.neon_level).abs() < 1e-5);
}

#[test]
fn auto_cycle_advances_the_clock_and_wraps_at_midnight() {
    let mut env = Env::new(1);
    env.set_auto_cycle(true);
    env.set_time(23.5);

    let start = env.state().time_of_day;
    let mut expected = start;
    for _ in 0..60 {
        env.update(0.1);
        expected = (expected + 0.1 * 24.0 / DAY_LENGTH_SECONDS).rem_euclid(24.0);
    }
    let end = env.state().time_of_day;

    assert!(end < start, "the clock should have wrapped past 24 h ({end} vs {start})");
    assert!((end - expected).abs() < 1e-3, "clock drifted: {end} vs {expected}");

    // 24 h of simulated time is ~180 s of real time.
    env.set_time(0.0);
    for _ in 0..1800 {
        env.update(0.1);
    }
    let after = env.state().time_of_day;
    assert!((after - 0.0).abs() < 0.5, "one day should take ~180 s, landed on {after}");
}

#[test]
fn set_time_wraps_negative_and_overflowing_values() {
    let mut env = Env::new(1);
    env.set_auto_cycle(false);

    env.set_time(-3.0);
    assert!((env.state().time_of_day - 21.0).abs() < 1e-4);
    env.set_time(25.5);
    assert!((env.state().time_of_day - 1.5).abs() < 1e-4);
    env.set_time(48.0);
    assert!(env.state().time_of_day.abs() < 1e-4);
    env.set_time(-0.25);
    assert!((env.state().time_of_day - 23.75).abs() < 1e-4);
}

#[test]
fn write_always_emits_exactly_env_stride_finite_values() {
    let mut env = Env::new(3);
    let mut out = Vec::new();

    env.write(&mut out);
    assert_eq!(out.len(), ENV_STRIDE);
    assert!(all_finite(&out));

    for hour in 0..24 {
        env.set_time(hour as f32);
        env.set_weather(WEATHER_STORM);
        for _ in 0..10 {
            env.update(0.1);
        }
        env.write(&mut out);
        assert_eq!(out.len(), ENV_STRIDE);
        assert!(all_finite(&out), "non finite env value at hour {hour}");
        assert!((0.0..=24.0).contains(&out[ENV_TIME_OF_DAY]));
        assert!((0.0..=1.0).contains(&out[ENV_DAY_FACTOR]));
        assert!((0.0..=1.0).contains(&out[ENV_NEON_LEVEL]));
        assert!((0.0..=1.0).contains(&out[ENV_WETNESS]));
        assert!((0.0..=2.0).contains(&out[ENV_WATER_AMP]));
    }
}

// ---------------------------------------------------------------------------
// weather state machine
// ---------------------------------------------------------------------------

#[test]
fn rain_weather_raises_rain_and_wetness() {
    let mut env = Env::new(5);
    env.set_weather(WEATHER_RAIN);

    for _ in 0..100 {
        env.update(0.1);
    }
    let s = env.state();
    assert!(s.rain > 0.5, "rain = {}", s.rain);
    assert!(s.wetness > 0.0, "wetness = {}", s.wetness);
    assert!(s.cloud > 0.5, "cloud = {}", s.cloud);
    assert!(s.wind > 0.1, "wind = {}", s.wind);
}

#[test]
fn clearing_the_weather_dries_the_rain_but_the_street_stays_wet() {
    let mut env = Env::new(5);
    env.set_weather(WEATHER_RAIN);
    for _ in 0..100 {
        env.update(0.1);
    }
    let wet = env.state().wetness;
    assert!(wet > 0.2);

    env.set_weather(WEATHER_CLEAR);
    for _ in 0..100 {
        env.update(0.1);
    }
    let s = env.state();
    assert!(s.rain < 0.1, "rain should have died down, got {}", s.rain);
    assert!(s.wetness > s.rain * 3.0, "wetness {} should outlive rain {}", s.wetness, s.rain);
    assert!(s.wetness < wet, "wetness must dry out eventually");
}

#[test]
fn storm_is_wetter_than_plain_rain() {
    let mut env = Env::new(5);
    env.set_weather(WEATHER_RAIN);
    for _ in 0..200 {
        env.update(0.1);
    }
    let rain = env.state();

    env.set_weather(WEATHER_STORM);
    for _ in 0..200 {
        env.update(0.1);
    }
    let storm = env.state();
    assert!(storm.rain > rain.rain, "storm {} vs rain {}", storm.rain, rain.rain);
    assert!(storm.wind > rain.wind, "storm {} vs rain {}", storm.wind, rain.wind);
    assert!(storm.water_amp > rain.water_amp);
    assert!(storm.water_amp <= 2.0);
}

#[test]
fn fog_and_snow_reach_their_own_targets() {
    let mut env = Env::new(5);
    env.set_weather(WEATHER_FOG);
    for _ in 0..200 {
        env.update(0.1);
    }
    let fog = env.state();
    assert!(fog.fog > 0.7, "fog = {}", fog.fog);
    assert!(fog.rain < 0.05, "fog should not rain, got {}", fog.rain);

    env.set_weather(WEATHER_SNOW);
    for _ in 0..200 {
        env.update(0.1);
    }
    let snow = env.state();
    assert!(snow.snow > 0.6, "snow = {}", snow.snow);
    assert!(snow.rain < 0.05, "snow should not rain, got {}", snow.rain);
    assert!(snow.wetness > 0.1, "snow leaves a wet film, got {}", snow.wetness);
}

#[test]
fn weather_values_ease_instead_of_snapping() {
    let mut env = Env::new(5);
    env.set_weather(WEATHER_CLEAR);
    for _ in 0..200 {
        env.update(0.1);
    }
    assert!(env.state().rain < 0.01);

    env.set_weather(WEATHER_STORM);
    env.update(0.1);
    let after_one_step = env.state().rain;
    assert!(after_one_step > 0.0, "rain should start rising");
    assert!(after_one_step < 0.2, "rain must not snap to the target, got {after_one_step}");
}

#[test]
fn auto_weather_changes_the_kind() {
    let mut env = Env::new(9);
    env.set_auto_weather(true);

    let mut kinds = vec![env.weather_kind()];
    let mut changes = 0;
    let mut first_change_at = -1.0f32;
    for step in 0..3000 {
        env.update(0.1);
        let kind = env.weather_kind();
        if kind != *kinds.last().unwrap() {
            changes += 1;
            if first_change_at < 0.0 {
                first_change_at = step as f32 * 0.1;
            }
        }
        kinds.push(kind);
    }
    assert!(changes >= 1, "auto weather never re-rolled");
    assert!(
        (40.0..=95.0).contains(&first_change_at),
        "first re-roll after {} s, expected 45..90 s",
        first_change_at
    );
    assert!(env.weather_kind() < WEATHER_KIND_COUNT);
}

#[test]
fn unknown_weather_kinds_are_clamped() {
    let mut env = Env::new(9);
    env.set_weather(999);
    assert!(env.weather_kind() < WEATHER_KIND_COUNT, "kind = {}", env.weather_kind());

    env.set_weather(u32::MAX);
    assert!(env.weather_kind() < WEATHER_KIND_COUNT);

    env.set_weather(WEATHER_SNOW);
    assert_eq!(env.weather_kind(), WEATHER_SNOW);
}

// ---------------------------------------------------------------------------
// rain / snow particles
// ---------------------------------------------------------------------------

#[test]
fn no_particles_when_it_is_dry() {
    let mut rain = Rain::new(11);
    rain.set_focus(0.0, 7.0, -6.0);
    rain.update(0.1, &env_state(0.0, 0.0));
    assert_eq!(rain.count(), 0);

    let mut out = Vec::new();
    rain.write(&mut out);
    assert!(out.is_empty());
}

#[test]
fn particle_count_scales_with_intensity_and_is_capped() {
    let mut light = Rain::new(11);
    light.update(0.1, &env_state(0.25, 0.0));
    let mut heavy = Rain::new(11);
    heavy.update(0.1, &env_state(1.0, 0.0));

    assert!(light.count() > 0);
    assert!(heavy.count() > light.count());
    assert!(heavy.count() <= MAX_RAIN);
    assert!(light.count() <= MAX_RAIN);

    let mut out = Vec::new();
    heavy.write(&mut out);
    assert_eq!(out.len(), heavy.count() * RAIN_STRIDE);
    assert!(all_finite(&out));
}

#[test]
fn particles_stay_inside_the_focus_box() {
    let (fx, fz) = (10.0f32, -6.0f32);
    let mut rain = Rain::new(13);
    rain.set_focus(fx, 7.0, fz);

    let mut env = env_state(1.0, 0.0);
    env.wind = 1.0;
    for _ in 0..50 {
        rain.update(0.1, &env);
    }

    let mut out = Vec::new();
    rain.write(&mut out);
    assert_eq!(out.len(), rain.count() * RAIN_STRIDE);
    assert!(rain.count() > 0);

    let tol = 0.5;
    for p in 0..rain.count() {
        let i = p * RAIN_STRIDE;
        let (x, y, z) = (out[i], out[i + 1], out[i + 2]);
        assert!(x >= fx - Rain::HALF_X - tol && x <= fx + Rain::HALF_X + tol, "x out of box: {x}");
        assert!(z >= fz - Rain::HALF_Z - tol && z <= fz + Rain::HALF_Z + tol, "z out of box: {z}");
        assert!(y >= 0.0, "particle below the ground: {y}");
        assert!(y <= Rain::TOP + tol, "particle above the box: {y}");
        assert!(out[i + RAIN_LEN] > 0.0);
        assert!((0.0..=1.0).contains(&out[i + RAIN_ALPHA]));
    }
}

#[test]
fn snow_falls_slower_and_is_shorter_than_rain() {
    let mut rainy = Rain::new(17);
    let mut snowy = Rain::new(17);

    let rain_env = env_state(1.0, 0.0);
    let snow_env = env_state(0.0, 1.0);

    // first frame spawns the particles, the second one measures the drift
    rainy.update(0.1, &rain_env);
    snowy.update(0.1, &snow_env);
    let mut a_rain = Vec::new();
    let mut a_snow = Vec::new();
    rainy.write(&mut a_rain);
    snowy.write(&mut a_snow);
    rainy.update(0.1, &rain_env);
    snowy.update(0.1, &snow_env);
    let mut b_rain = Vec::new();
    let mut b_snow = Vec::new();
    rainy.write(&mut b_rain);
    snowy.write(&mut b_snow);

    assert_eq!(a_rain.len(), b_rain.len());
    assert_eq!(a_snow.len(), b_snow.len());
    assert!(rainy.count() > 0 && snowy.count() > 0);

    // Mean fall of the particles that did not wrap around.
    let mean_fall = |a: &[f32], b: &[f32]| -> f32 {
        let n = a.len() / RAIN_STRIDE;
        let mut sum = 0.0;
        let mut count = 0;
        for p in 0..n {
            let i = p * RAIN_STRIDE;
            let d = a[i + RAIN_Y] - b[i + RAIN_Y];
            if d >= 0.0 {
                sum += d;
                count += 1;
            }
        }
        if count == 0 { 0.0 } else { sum / count as f32 }
    };

    let rain_fall = mean_fall(&a_rain, &b_rain);
    let snow_fall = mean_fall(&a_snow, &b_snow);
    assert!(rain_fall > snow_fall * 2.0, "rain fall {rain_fall} vs snow fall {snow_fall}");

    // streak length
    let rain_len = b_rain[RAIN_LEN];
    let snow_len = b_snow[RAIN_LEN];
    assert!(rain_len > 0.5 && rain_len < 2.0, "rain streak length {rain_len}");
    assert!(snow_len < 0.2, "snow streak length {snow_len}");
    assert!(snow_len < rain_len);
}

// ---------------------------------------------------------------------------
// water ripples
// ---------------------------------------------------------------------------

#[test]
fn add_ripple_adds_exactly_one_record() {
    let mut water = Water::new(21);
    assert_eq!(water.count(), 0);

    water.add_ripple(3.0, 18.0, 1.0);
    assert_eq!(water.count(), 1);

    let mut out = Vec::new();
    water.write(&mut out);
    assert_eq!(out.len(), RIPPLE_STRIDE);
    assert_eq!(out[RIPPLE_X], 3.0);
    assert_eq!(out[RIPPLE_Z], 18.0);
    assert_eq!(out[RIPPLE_AGE], 0.0);
    assert!((out[RIPPLE_STRENGTH] - 1.0).abs() < 1e-6);
}

#[test]
fn ripple_count_never_exceeds_max_ripples() {
    let mut water = Water::new(21);
    for i in 0..(MAX_RIPPLES as i32 * 4) {
        water.add_ripple(i as f32, 20.0, 0.5);
    }
    assert_eq!(water.count(), MAX_RIPPLES);

    let mut out = Vec::new();
    water.write(&mut out);
    assert_eq!(out.len(), MAX_RIPPLES * RIPPLE_STRIDE);
    assert!(all_finite(&out));
}

#[test]
fn ripple_strength_is_clamped() {
    let mut water = Water::new(21);
    water.add_ripple(0.0, 0.0, 5.0);
    water.add_ripple(0.0, 0.0, -3.0);
    let mut out = Vec::new();
    water.write(&mut out);
    assert!((out[RIPPLE_STRENGTH] - 1.0).abs() < 1e-6);
    assert!((out[RIPPLE_STRIDE + RIPPLE_STRENGTH]).abs() < 1e-6);
}

#[test]
fn ripples_expire_after_six_seconds() {
    let mut water = Water::new(21);
    water.add_ripple(0.0, 20.0, 1.0);

    for _ in 0..50 {
        water.update(0.1, &EnvState::default());
    }
    assert_eq!(water.count(), 1, "a 5 s old ripple is still alive");

    for _ in 0..20 {
        water.update(0.1, &EnvState::default());
    }
    assert_eq!(water.count(), 0, "ripples should be gone after 7 s");
}

#[test]
fn reported_strength_fades_with_age() {
    let mut water = Water::new(21);
    water.add_ripple(0.0, 20.0, 1.0);

    let mut out = Vec::new();
    water.write(&mut out);
    let s0 = out[RIPPLE_STRENGTH];
    assert!((s0 - 1.0).abs() < 1e-6);

    let mut last = s0;
    for _ in 0..70 {
        water.update(0.1, &EnvState::default());
        if water.count() == 0 {
            break;
        }
        water.write(&mut out);
        let s = out[RIPPLE_STRENGTH];
        assert!(s <= last + 1e-6, "strength must not grow with age");
        last = s;
    }
    assert!(last < s0, "strength must fade");
    assert_eq!(water.count(), 0, "the ripple expired");
}

#[test]
fn rain_spawns_ripples_on_the_water() {
    let mut water = Water::new(21);
    let env = EnvState { rain: 1.0, ..EnvState::default() };
    for _ in 0..100 {
        water.update(0.1, &env);
    }
    assert!(water.count() > 0, "rain should spawn ripples");
    assert!(water.count() <= MAX_RIPPLES);

    let mut out = Vec::new();
    water.write(&mut out);
    assert!(all_finite(&out));
}

#[test]
fn click_ripples_survive_heavy_rain() {
    let mut water = Water::new(21);
    let env = EnvState { rain: 1.0, ..EnvState::default() };
    for _ in 0..100 {
        water.update(0.1, &env);
    }
    assert!(water.count() > 0, "rain should spawn ripples");
    assert!(water.count() <= MAX_RIPPLES);

    // A click ripple uses a position the rain band can never produce.
    water.add_ripple(123.0, 45.0, 1.0);
    for _ in 0..10 {
        water.update(0.1, &env);
    }

    let mut out = Vec::new();
    water.write(&mut out);
    let n = out.len() / RIPPLE_STRIDE;
    let found = (0..n).any(|i| {
        out[i * RIPPLE_STRIDE + RIPPLE_X] == 123.0
            && out[i * RIPPLE_STRIDE + RIPPLE_Z] == 45.0
            && out[i * RIPPLE_STRIDE + RIPPLE_STRENGTH] > 0.2
    });
    assert!(found, "the click ripple was pushed out by the rain drops");
}

// ---------------------------------------------------------------------------
// robustness + determinism
// ---------------------------------------------------------------------------

#[test]
fn zero_and_large_steps_never_panic() {
    let mut env = Env::new(31);
    let mut rain = Rain::new(31);
    let mut water = Water::new(31);
    rain.set_focus(0.0, 7.0, -6.0);

    for _ in 0..20 {
        env.update(0.0);
        env.update(0.1);
        env.update(0.1);
        let s = env.state();
        rain.update(0.0, &s);
        rain.update(0.1, &s);
        water.update(0.0, &s);
        water.update(0.1, &s);
    }

    let mut e = Vec::new();
    let mut r = Vec::new();
    let mut w = Vec::new();
    env.write(&mut e);
    rain.write(&mut r);
    water.write(&mut w);
    assert!(all_finite(&e) && all_finite(&r) && all_finite(&w));
}

#[test]
fn extreme_focus_coordinates_stay_finite() {
    let mut rain = Rain::new(31);
    rain.set_focus(1.0e9, 1.0e9, -1.0e9);
    let mut env = env_state(1.0, 0.0);
    env.wind = 1.0;
    for _ in 0..20 {
        rain.update(0.1, &env);
    }
    let mut out = Vec::new();
    rain.write(&mut out);
    assert!(all_finite(&out));

    let mut water = Water::new(31);
    water.set_focus(1.0e9, -1.0e9);
    let env = env_state(1.0, 0.0);
    for _ in 0..20 {
        water.update(0.1, &env);
    }
    water.write(&mut out);
    assert!(all_finite(&out));

    // NaN input must not poison the simulation either.
    let mut env2 = Env::new(31);
    env2.set_time(f32::NAN);
    env2.update(f32::NAN);
    let mut out2 = Vec::new();
    env2.write(&mut out2);
    assert!(all_finite(&out2));
}

fn simulate(seed: u32) -> (Vec<f32>, Vec<f32>, Vec<f32>) {
    let mut env = Env::new(seed);
    let mut rain = Rain::new(seed);
    let mut water = Water::new(seed);
    let mut e = Vec::new();
    let mut r = Vec::new();
    let mut w = Vec::new();

    env.set_weather(WEATHER_RAIN);
    env.set_auto_weather(true);
    env.set_auto_cycle(true);

    for i in 0..60 {
        rain.set_focus(i as f32 * 0.5, 7.0, -6.0);
        env.update(0.1);
        let s = env.state();
        rain.update(0.1, &s);
        water.update(0.1, &s);
        env.write(&mut e);
        rain.write(&mut r);
        water.write(&mut w);
    }
    (e, r, w)
}

#[test]
fn identical_seeds_produce_identical_output() {
    let a = simulate(1234);
    let b = simulate(1234);
    assert_eq!(a.0, b.0, "env output differs");
    assert_eq!(a.1, b.1, "rain output differs");
    assert_eq!(a.2, b.2, "water output differs");

    let c = simulate(4321);
    assert_ne!(a.1, c.1, "different seeds should give different particles");
}
