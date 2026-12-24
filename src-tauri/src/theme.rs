use std::{collections::BTreeMap, path::Path};
const KEYS: [(&str, &str); 9] = [
    ("background", "bg"),
    ("dark_background", "surface"),
    ("darker_background", "deep"),
    ("selection", "raised"),
    ("foreground", "fg"),
    ("dark_foreground", "muted"),
    ("accent", "accent"),
    ("blue", "link"),
    ("red", "warn"),
];
/// Omarchy keeps the live theme at a fixed path; parse only the flat key = "value" lines Liner uses.
fn parse(text: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::from([("mode".into(), "dark".into())]);
    for line in text.lines() {
        let Some((key, value)) = line.trim().split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"');
        let key = key.trim();
        if let Some((_, css)) = KEYS.iter().find(|(k, _)| *k == key) {
            if value.starts_with('#') && value.len() >= 7 {
                map.insert((*css).into(), value.into());
            }
        } else if key == "mode" && (value == "dark" || value == "light") {
            map.insert("mode".into(), value.into());
        }
    }
    map
}
#[tauri::command]
pub fn theme() -> BTreeMap<String, String> {
    let Ok(home) = std::env::var("HOME") else {
        return parse("");
    };
    let file = Path::new(&home).join(".local/state/omarchy/current/theme/colors.toml");
    parse(&std::fs::read_to_string(file).unwrap_or_default())
}
#[cfg(test)]
mod tests {
    use super::parse;
    #[test]
    fn reads_only_known_colors() {
        let m=parse("mode = \"light\"\naccent = \"#dcd7ba\"\nbackground = \"#1f1f28\"\naccent_bright = \"#ffffff\"\nbroken = \"red\"");
        assert_eq!(m["accent"], "#dcd7ba");
        assert_eq!(m["mode"], "light");
        assert_eq!(m.get("broken"), None);
        assert_eq!(parse("").len(), 1);
    }
}
