//! Zero-dependency static HTML5 study-pack generator for STEM courses.

pub mod builder;
pub mod cli;
pub mod exam_prep;
pub mod json;
pub mod markdown_engine;
pub mod output;
pub mod qa_parser;
pub mod search_indexer;
pub mod serve;
pub mod sha256;
pub mod slides_compiler;
pub mod urls;
pub mod validator;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
