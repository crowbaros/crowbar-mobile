import UIKit

/// UIKit's own placeholder grey is too faint on a dark bar, and react-native-screens has no prop
/// for it. A bar is installed some time after React asks for it, so this keeps looking for a second.
final class SearchPlaceholderTint {
  static let shared = SearchPlaceholderTint()
  private var pending: DispatchWorkItem?

  func apply(_ color: UIColor, attempts: Int = 20) {
    pending?.cancel()
    pending = nil
    colorSearchPlaceholders(color)
    guard attempts > 1 else { return }
    let next = DispatchWorkItem { [weak self] in self?.apply(color, attempts: attempts - 1) }
    pending = next
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: next)
  }
}

private func colorSearchPlaceholders(_ color: UIColor) {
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
      let placeholder = field.placeholder, !placeholder.isEmpty,
      field.attributedPlaceholder?.attribute(.foregroundColor, at: 0, effectiveRange: nil)
        as? UIColor != color
    else { continue }
    field.attributedPlaceholder = NSAttributedString(
      string: placeholder, attributes: [.foregroundColor: color])
  }
}
