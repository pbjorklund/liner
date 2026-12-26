//! Never enumerate the listener's players, even when running one test directly.
use std::{
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
    time::Duration,
};

pub struct Bus {
    daemon: Child,
    address: String,
}

impl Bus {
    pub fn new() -> Self {
        let daemon = Command::new("dbus-daemon")
            .args(["--session", "--nofork", "--print-address=1"])
            .stdout(Stdio::piped())
            .spawn()
            .expect("start a private test bus");
        let mut bus = Self {
            daemon,
            address: String::new(),
        };
        let output = bus.daemon.stdout.take().unwrap();
        BufReader::new(output).read_line(&mut bus.address).unwrap();
        assert!(bus.address.starts_with("unix:"));
        bus
    }

    pub fn builder(&self) -> zbus::connection::Builder<'_> {
        zbus::connection::Builder::address(self.address.trim())
            .unwrap()
            .method_timeout(Duration::from_secs(2))
    }
}

impl Drop for Bus {
    fn drop(&mut self) {
        let _ = self.daemon.kill();
        let _ = self.daemon.wait();
    }
}
