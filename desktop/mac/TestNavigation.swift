import Foundation

@main
struct TestNavigation {
    static func main() {
        for address in ["https://libraryofalexandria.si/library", "https://libraryofalexandria.si:443/sign-in",
                        "https://LIBRARYOFALEXANDRIA.SI/about"] {
            precondition(Destination.isLibrary(URL(string: address)!))
        }
        for address in ["https://abc-angels.com", "https://libraryofalexandria.si.example.org"] {
            let url = URL(string: address)!
            precondition(!Destination.isLibrary(url) && Destination.isHTTPS(url))
        }
        for address in ["https://libraryofalexandria.si:444/", "https://example.org@libraryofalexandria.si/",
                        "file:///tmp/other", "javascript:alert(1)", "http://libraryofalexandria.si/"] {
            precondition(!Destination.isLibrary(URL(string: address)!))
        }
        print("Navigation checks passed")
    }
}
