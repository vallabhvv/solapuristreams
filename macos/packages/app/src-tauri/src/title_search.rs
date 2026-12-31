//! Titles of channels, movies and series held in memory while the search is open (about 4 MB for 100,000 titles).
//!
//! Asking the database for every letter took seconds with several big playlists. Titles with a typing mistake are found
//! too, but only offered when few titles match as typed: same rules as the Android app (`TitleIndex`, `FuzzySearch`).

use std::collections::HashMap;
use std::sync::Arc;

use parking_lot::RwLock;
use tauri::State;

use crate::storage::DbState;

/// How alike a title must be, 0..1. Lower finds wrong names.
const CLOSE_ENOUGH: f32 = 0.74;
/// Titles compared word by word for one search.
const CANDIDATES: usize = 400;
const MAX_GROUPS: usize = 24;

#[derive(Default)]
pub struct TitleSearchState(RwLock<HashMap<String, Arc<TitleIndex>>>);

/// The letter without its accent, for the Latin letters titles use.
fn plain(c: char) -> char {
    match c {
        'à'..='å' | 'ā' | 'ă' | 'ą' => 'a',
        'ç' | 'ć' | 'č' => 'c',
        'ď' | 'đ' => 'd',
        'è'..='ë' | 'ē' | 'ė' | 'ę' | 'ě' => 'e',
        'ğ' => 'g',
        'ì'..='ï' | 'ī' | 'į' | 'ı' => 'i',
        'ł' => 'l',
        'ñ' | 'ń' | 'ň' => 'n',
        'ò'..='ö' | 'ø' | 'ő' => 'o',
        'ř' => 'r',
        'ś' | 'š' | 'ş' | 'ș' => 's',
        'ť' | 'ţ' | 'ț' => 't',
        'ù'..='ü' | 'ū' | 'ů' | 'ű' => 'u',
        'ý' | 'ÿ' => 'y',
        'ź' | 'ż' | 'ž' => 'z',
        'ё' => 'е',
        _ => c,
    }
}

/// Signs that belong to the letter before them (accents, and the virama and nukta of the Indian scripts).
fn is_mark(c: char) -> bool {
    matches!(c, '\u{0300}'..='\u{036F}')
        || (('\u{0900}'..='\u{0DFF}').contains(&c) && matches!(c as u32 & 0x7F, 0x3C | 0x4D))
        || c == '\u{0DCA}'
}

/// Small letters, everything but letters and digits as one space, so "Spider-Man: No Way" is found by "spider man no
/// way" and "K.G.F" by "kgf".
fn normalise(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut gap = false;
    let mut run = 0; // letters since the last space or dot
    for c in text.chars() {
        if ('\u{0300}'..='\u{036F}').contains(&c) {
            continue;
        }
        if !c.is_alphanumeric() && !is_mark(c) {
            // "K.G.F": single letters with dots are one word.
            if c == '.' && run == 1 {
                run = 0;
            } else {
                gap = true;
            }
            continue;
        }
        if gap {
            if !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            run = 0;
        }
        run += 1;
        out.extend(c.to_lowercase().map(plain));
    }
    out
}

pub struct TitleIndex {
    /// All titles, each closed by a line break.
    text: String,
    starts: Vec<u32>,
    ids: Vec<String>,
}

impl TitleIndex {
    /// `rows` in the order equally good hits are shown in.
    fn build(rows: impl Iterator<Item = (String, String)>) -> Self {
        let mut index = TitleIndex { text: String::new(), starts: vec![0], ids: Vec::new() };
        for (id, title) in rows {
            index.text.push_str(&normalise(&title));
            index.text.push('\n');
            index.starts.push(index.text.len() as u32);
            index.ids.push(id);
        }
        index
    }

    fn title(&self, i: usize) -> &str {
        &self.text[self.starts[i] as usize..self.starts[i + 1] as usize - 1]
    }

    /// Titles that hold every word of the query. A word is given in its spellings (Latin, Cyrillic).
    fn containing(&self, query: &str, words: &[Vec<String>], limit: usize) -> Vec<usize> {
        let typed = normalise(query);
        let words: Vec<Vec<String>> = words
            .iter()
            .map(|spellings| spellings.iter().map(|s| normalise(s)).filter(|s| !s.is_empty()).collect::<Vec<_>>())
            .filter(|spellings| !spellings.is_empty())
            .collect();
        if words.is_empty() {
            return Vec::new();
        }
        // Best first: the title starts with all that was typed, with its first word, a word of it does, anywhere.
        let mut hits: [Vec<usize>; 4] = Default::default();
        for i in 0..self.ids.len() {
            let title = self.title(i);
            let mut rank = 3;
            let all = words.iter().enumerate().all(|(n, spellings)| {
                spellings.iter().any(|s| match title.find(s.as_str()) {
                    None => false,
                    Some(at) => {
                        if n == 0 {
                            rank = if title.starts_with(&typed) {
                                0
                            } else if at == 0 {
                                1
                            } else if title.as_bytes()[at - 1] == b' ' || title.contains(&format!(" {}", s)) {
                                2
                            } else {
                                3
                            };
                        }
                        true
                    }
                })
            });
            if all && hits[rank].len() < limit {
                hits[rank].push(i);
                if hits[0].len() == limit {
                    break;
                }
            }
        }
        hits.concat().into_iter().take(limit).collect()
    }

    /// Titles that look like the query although it is misspelt, joined or split differently, best first.
    fn close(&self, query: &str, limit: usize) -> Vec<usize> {
        let query = normalise(query);
        let groups = letter_groups(&query);
        if groups.is_empty() {
            return Vec::new();
        }
        // The titles that share most letter groups with the query are compared word by word.
        let enough = groups.len().div_ceil(3);
        let mut shared: Vec<(usize, usize)> = (0..self.ids.len())
            .filter_map(|i| {
                let title = self.title(i);
                let n = groups.iter().filter(|g| title.contains(g.as_str())).count();
                (n >= enough).then_some((n, i))
            })
            .collect();
        shared.sort_by_key(|&(n, i)| (std::cmp::Reverse(n), self.title(i).len()));
        shared.truncate(CANDIDATES);
        let wanted: Vec<Vec<char>> = query.split(' ').map(|w| w.chars().collect()).collect();
        let mut close: Vec<(f32, usize)> = shared
            .into_iter()
            .map(|(_, i)| (likeness(&wanted, self.title(i)), i))
            .filter(|&(score, _)| score >= CLOSE_ENOUGH)
            .collect();
        close.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| self.title(a.1).len().cmp(&self.title(b.1).len())));
        close.into_iter().take(limit).map(|(_, i)| i).collect()
    }

    pub fn search(&self, query: &str, words: &[Vec<String>], limit: usize) -> Vec<String> {
        let mut hits = self.containing(query, words, limit);
        // Three letters are too few to tell a mistake from another word.
        if hits.len() < limit && query.trim().chars().count() > 3 {
            for i in self.close(query, limit) {
                if hits.len() < limit && !hits.contains(&i) {
                    hits.push(i);
                }
            }
        }
        hits.into_iter().map(|i| self.ids[i].clone()).collect()
    }
}

/// The query's letter groups: three letters, or two for short words.
fn letter_groups(query: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for word in query.split(' ') {
        let letters: Vec<char> = word.chars().collect();
        let n = if letters.len() <= 4 { 2 } else { 3 };
        for group in letters.windows(n.min(letters.len()).max(1)) {
            let group: String = group.iter().collect();
            if group.chars().count() >= 2 && !out.contains(&group) && out.len() < MAX_GROUPS {
                out.push(group);
            }
        }
    }
    out
}

/// How well the title has every word of the query, longer words counting more.
fn likeness(wanted: &[Vec<char>], title: &str) -> f32 {
    let mut names: Vec<Vec<char>> = title.split(' ').map(|w| w.chars().collect()).collect();
    // "spiderman" also finds "Spider-Man", and "spider man" finds "Spiderman".
    let pairs: Vec<Vec<char>> = names.windows(2).map(|w| [w[0].as_slice(), w[1].as_slice()].concat()).collect();
    names.extend(pairs);
    let best = |word: &[char]| names.iter().map(|name| alike(word, name)).fold(0.0, f32::max);
    let letters: usize = wanted.iter().map(Vec::len).sum();
    let by_word = wanted.iter().map(|w| best(w) * w.len() as f32).sum::<f32>() / letters.max(1) as f32;
    if wanted.len() > 1 {
        by_word.max(best(&wanted.concat()))
    } else {
        by_word
    }
}

/// 1 = the same; the beginning of a longer word counts almost as much (still typing).
fn alike(a: &[char], b: &[char]) -> f32 {
    if a == b {
        return 1.0;
    }
    let whole = 1.0 - distance(a, b) as f32 / a.len().max(b.len()).max(1) as f32;
    if b.len() <= a.len() || a.len() < 3 {
        return whole;
    }
    whole.max(1.0 - distance(a, &b[..a.len()]) as f32 / a.len() as f32 - 0.05)
}

/// Letters to change, add, remove or swap with their neighbour to get from `a` to `b`.
fn distance(a: &[char], b: &[char]) -> usize {
    let mut before = vec![0; b.len() + 1];
    let mut last: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut row = vec![i; b.len() + 1];
        for j in 1..=b.len() {
            let same = a[i - 1] == b[j - 1];
            row[j] = (last[j] + 1).min(row[j - 1] + 1).min(last[j - 1] + usize::from(!same));
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                row[j] = row[j].min(before[j - 2] + 1);
            }
        }
        before = std::mem::replace(&mut last, row);
    }
    last[b.len()]
}

/// Reads the titles of one kind into memory. `sql` returns id and title of what the user can see (mediaSearch.ts).
#[tauri::command]
pub async fn title_search_load(
    db: State<'_, DbState>,
    state: State<'_, TitleSearchState>,
    kind: String,
    sql: String,
    params: Vec<String>,
) -> Result<usize, String> {
    let db = db.db.clone();
    let index = tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<TitleIndex> {
        let conn = db.get_conn()?;
        let mut statement = conn.prepare(&sql)?;
        anyhow::ensure!(statement.readonly(), "only reads");
        let rows = statement.query_map(rusqlite::params_from_iter(params), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?.unwrap_or_default()))
        })?;
        Ok(TitleIndex::build(rows.filter_map(Result::ok)))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    let size = index.ids.len();
    state.0.write().insert(kind, Arc::new(index));
    Ok(size)
}

/// Ids of the best titles, `None` while the titles are not loaded.
#[tauri::command]
pub async fn title_search(
    state: State<'_, TitleSearchState>,
    kind: String,
    query: String,
    words: Vec<Vec<String>>,
    limit: usize,
) -> Result<Option<Vec<String>>, String> {
    let index = state.0.read().get(&kind).cloned();
    Ok(index.map(|index| index.search(&query, &words, limit)))
}

/// The search was closed: the memory is given back.
#[tauri::command]
pub fn title_search_clear(state: State<'_, TitleSearchState>) {
    state.0.write().clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index(titles: &[&str]) -> TitleIndex {
        TitleIndex::build(titles.iter().map(|t| (t.to_string(), t.to_string())))
    }

    fn search(index: &TitleIndex, query: &str, limit: usize) -> Vec<String> {
        let words: Vec<Vec<String>> = query.split_whitespace().map(|w| vec![w.to_string()]).collect();
        index.search(query, &words, limit)
    }

    #[test]
    fn best_match_first_and_words_in_any_order() {
        let titles = index(&["City News", "Cartoonews", "News 24", "Sport"]);
        assert_eq!(search(&titles, "news", 3), ["News 24", "City News", "Cartoonews"]);
        assert_eq!(search(&titles, "news city", 3), ["City News"]);
        let numbers = index(&["CH 000543 Sports", "CH 054300 Kids"]);
        assert_eq!(search(&numbers, "ch 0543", 3), ["CH 054300 Kids", "CH 000543 Sports"]);
    }

    #[test]
    fn punctuation_accents_and_indian_scripts() {
        let titles = index(&["K.G.F: Chapter 2", "Spider-Man: No Way Home", "Amélie", "स्टार प्रवाह"]);
        assert_eq!(search(&titles, "kgf", 1), ["K.G.F: Chapter 2"]);
        assert_eq!(search(&titles, "spider man no way", 1), ["Spider-Man: No Way Home"]);
        assert_eq!(search(&titles, "amelie", 1), ["Amélie"]);
        assert_eq!(search(&titles, "प्रवाह", 1), ["स्टार प्रवाह"]);
    }

    #[test]
    fn typing_mistakes_still_find_the_title() {
        let titles = index(&["Avengers: Endgame", "Spider-Man", "Baahubali The Beginning", "Dangal", "Interstellar", "The Lion King", "Lone Survivor"]);
        for (typed, wanted) in [
            ("avngers endgam", "Avengers: Endgame"),
            ("spiderman", "Spider-Man"),
            ("bahubli", "Baahubali The Beginning"),
            ("intersteler", "Interstellar"),
            ("loin king", "The Lion King"),
        ] {
            assert_eq!(search(&titles, typed, 3).first().map(String::as_str), Some(wanted), "{typed}");
        }
        assert!(search(&titles, "football", 3).is_empty());
        assert!(search(&titles, "xyz", 3).is_empty());
    }

    #[test]
    fn a_hundred_thousand_titles_answer_at_once() {
        let titles = TitleIndex::build((0..100_000).map(|i| (i.to_string(), format!("CH {i:06} News Movies {}", i % 977))));
        let start = std::time::Instant::now();
        assert_eq!(search(&titles, "news 000977", 3).len(), 3);
        assert!(!search(&titles, "nwes movis", 3).is_empty());
        // Unoptimised test builds are about ten times slower than the app.
        assert!(start.elapsed().as_millis() < 3_000, "{:?}", start.elapsed());
    }
}
