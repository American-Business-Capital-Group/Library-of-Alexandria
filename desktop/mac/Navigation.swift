import Foundation

enum Destination {
    static let library = URL(string: "https://libraryofalexandria.si/library")!
    static let start = URL(string: "https://libraryofalexandria.si/")!

    static func isHTTPS(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && url.host?.isEmpty == false &&
            url.user == nil && url.password == nil
    }

    static func isLibrary(_ url: URL) -> Bool {
        isHTTPS(url) && url.host?.lowercased() == library.host &&
            (url.port == nil || url.port == 443)
    }
}
