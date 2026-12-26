//! Policy for the Windows media session adapter, independent of WinRT.
//! Times from Windows are in 100 ns units, not milliseconds.
use std::hash::{BuildHasher, RandomState};
use std::sync::LazyLock;

pub const TICKS: i64 = 10_000;
pub const CHANGED: &str = "The track changed. Select a line on the current track.";

pub struct Source<S> {
    pub handle: S,
    pub app: String,
    pub label: String,
    pub playing: bool,
    pub current: bool,
}

// A source app ID is stable across launches, but several sessions may belong
// to the same app. Never use an app ID alone to dispatch a seek.
pub struct Session<S> {
    pub source: Source<S>,
    serial: u64,
    started: u64,
}

impl<S> Session<S> {
    pub fn key(&self, title: &str, artist: &str, album: &str, duration: i64) -> String {
        static SALT: LazyLock<RandomState> = LazyLock::new(RandomState::new);
        format!(
            "{:016x}",
            SALT.hash_one((
                self.serial,
                &self.source.app,
                title,
                artist,
                album,
                duration
            ))
        )
    }
}

pub struct Sessions<S> {
    pub all: Vec<Session<S>>,
    count: u64,
    selected: Option<u64>,
    choice: Option<String>,
}

impl<S> Default for Sessions<S> {
    fn default() -> Self {
        Self {
            all: Vec::new(),
            count: 0,
            selected: None,
            choice: None,
        }
    }
}

impl<S: Eq> Sessions<S> {
    pub fn observe(&mut self, sources: Vec<Source<S>>) {
        let last = std::mem::take(&mut self.all);
        self.count += 1;
        let poll = self.count;
        for source in sources {
            let old = last
                .iter()
                .find(|s| s.source.handle == source.handle && s.source.app == source.app);
            let serial = old.map(|s| s.serial).unwrap_or_else(|| {
                self.count += 1;
                self.count
            });
            let started = old.filter(|s| s.source.playing).map_or(poll, |s| s.started);
            self.all.push(Session {
                source,
                serial,
                started,
            });
        }
    }

    pub fn select(&mut self, app: Option<&str>) -> Option<&Session<S>> {
        if self.choice.as_deref() != app {
            self.selected = None;
            self.choice = app.map(String::from);
        }
        let eligible = self
            .all
            .iter()
            .filter(|s| app.is_none_or(|a| a == s.source.app));
        let newest = eligible
            .clone()
            .filter(|s| s.source.playing)
            .max_by_key(|s| (s.started, s.source.current, Some(s.serial) == self.selected));
        let last = eligible.clone().find(|s| Some(s.serial) == self.selected);
        let fixed_pause = || app.and_then(|_| eligible.max_by_key(|s| s.source.current));
        let selected = newest.or(last).or_else(fixed_pause);
        self.selected = selected.map(|s| s.serial);
        selected
    }

    pub fn target(&mut self, app: &str) -> Result<&Session<S>, &'static str> {
        let last = self.selected;
        let choice = self.choice.clone();
        if self.select(choice.as_deref()).map(|s| s.serial) != last {
            return Err(CHANGED);
        }
        self.all
            .iter()
            .find(|s| Some(s.serial) == self.selected && s.source.app == app)
            .ok_or(CHANGED)
    }
}

#[derive(Default, Debug, Clone, Copy)]
pub struct Timeline {
    pub start: i64,
    pub end: i64,
    pub position: i64,
    pub updated: i64,
    pub min_seek: i64,
    pub max_seek: i64,
}

impl Timeline {
    pub fn duration(self) -> i64 {
        self.end.saturating_sub(self.start).max(0) / TICKS
    }

    // Windows may publish a single timeline when playback starts and leave it
    // unchanged until the next seek. Advance from that sample, never from zero.
    pub fn position(self, now: i64, playing: bool, rate: f64) -> Option<i64> {
        let duration = self.duration();
        let base = self.position.checked_sub(self.start)?;
        if duration == 0 || base < 0 || self.position > self.end || self.updated <= 0 {
            return None;
        }
        let elapsed = if playing && rate.is_finite() && rate > 0.0 {
            let ticks = now.saturating_sub(self.updated).max(0);
            (ticks as f64 * rate) as i64
        } else {
            0
        };
        Some((base.saturating_add(elapsed) / TICKS).min(duration))
    }

    pub fn seek(self, ms: i64, supported: bool) -> Result<i64, &'static str> {
        if !supported {
            return Err("The player cannot seek in this track.");
        }
        let pos = ms
            .checked_mul(TICKS)
            .and_then(|n| n.checked_add(self.start))
            .ok_or("Invalid timestamp.")?;
        if ms < 0
            || pos >= self.end
            || pos < self.min_seek
            || (self.max_seek > self.min_seek && pos > self.max_seek)
        {
            return Err("This line is outside the player's seek range.");
        }
        Ok(pos)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(handle: u8, app: &str, playing: bool, current: bool) -> Source<u8> {
        Source {
            handle,
            app: app.into(),
            label: app.into(),
            playing,
            current,
        }
    }

    #[test]
    fn newest_start_or_resume_then_last_pause_or_nothing() {
        let mut sessions = Sessions::default();
        let mut poll = |first, second, choice| {
            sessions.observe(vec![
                source(1, "a", first, true),
                source(2, "b", second, false),
            ]);
            sessions.select(choice).map(|s| s.source.handle)
        };
        assert_eq!(poll(false, false, None), None);
        assert_eq!(poll(true, true, None), Some(1));
        assert_eq!(poll(true, false, None), Some(1));
        assert_eq!(poll(true, true, None), Some(2));
        assert_eq!(poll(true, true, None), Some(2));
        assert_eq!(poll(true, false, None), Some(1));
        assert_eq!(poll(false, false, None), Some(1));
        assert_eq!(poll(true, false, Some("b")), Some(2));
        assert_eq!(poll(true, true, Some("missing")), None);
        sessions.observe(vec![]);
        assert!(sessions.select(None).is_none());
    }

    #[test]
    fn a_seek_belongs_to_one_session_and_recording() {
        let mut sessions = Sessions::default();
        sessions.observe(vec![source(1, "browser", true, true)]);
        let key = sessions
            .select(None)
            .unwrap()
            .key("Gate", "North Loop", "Test", 1000);
        assert!(sessions.target("other").is_err());
        let session = sessions.target("browser").unwrap();
        assert_eq!(session.source.label, "browser");
        assert_ne!(session.key("Exit", "North Loop", "Test", 1000), key);
        sessions.observe(vec![source(2, "browser", true, true)]);
        assert!(sessions.target("browser").is_err());
        assert_ne!(
            sessions
                .select(None)
                .unwrap()
                .key("Gate", "North Loop", "Test", 1000),
            key
        );
    }

    #[test]
    fn timeline_accounts_for_the_start_rate_pause_unknown_position_and_seek_bounds() {
        let t = Timeline {
            start: TICKS * 1000,
            end: 101000 * TICKS,
            position: TICKS * 4000,
            updated: 100 * TICKS,
            min_seek: 2000 * TICKS,
            max_seek: 99000 * TICKS,
        };
        assert_eq!(t.duration(), 100000);
        assert_eq!(t.position(2100 * TICKS, true, 1.5), Some(6000));
        assert_eq!(t.position(2100 * TICKS, false, 1.5), Some(3000));
        assert_eq!(t.position(i64::MAX, true, 1.0), Some(100000));
        assert_eq!(Timeline::default().position(500, true, 1.0), None);
        assert_eq!(Timeline { updated: 0, ..t }.position(500, true, 1.0), None);
        assert_eq!(t.seek(5000, true), Ok(6000 * TICKS));
        assert!(t.seek(5000, false).is_err());
        for ms in [-1, 0, 99000, 100000, i64::MAX] {
            assert!(t.seek(ms, true).is_err());
        }
    }
}
