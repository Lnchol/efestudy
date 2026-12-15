fn main() {
    let args: Vec<String> = std::env::args().collect();
    std::process::exit(efestudy::cli::run(&args));
}
