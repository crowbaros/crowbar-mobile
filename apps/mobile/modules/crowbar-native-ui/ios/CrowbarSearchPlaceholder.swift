import UIKit

/// UIKit's own placeholder grey is too faint on a dark bar, and react-native-screens has no prop
/// for it.
func colorSearchPlaceholders(_ color: UIColor) {
  let windows = UIApplication.shared.connectedScenes
    .compactMap { $0 as? UIWindowScene }
    .flatMap(\.windows)
  var pending = windows.compactMap(\.rootViewController)
  while let controller = pending.popLast() {
    pending += controller.children
    if let presented = controller.presentedViewController,
      presented.presentingViewController === controller
    {
      pending.append(presented)
    }
    guard let field = controller.navigationItem.searchController?.searchBar.searchTextField,
      let placeholder = field.placeholder
    else { continue }
    field.attributedPlaceholder = NSAttributedString(
      string: placeholder, attributes: [.foregroundColor: color])
  }
}
