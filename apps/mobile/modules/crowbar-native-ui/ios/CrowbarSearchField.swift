import UIKit

/// UIKit's own placeholder grey is too faint on a dark bar, and react-native-screens has no prop
/// for it. A bar is installed some time after React asks for it, so this keeps looking for a second.
final class SearchFieldSetup {
  static let shared = SearchFieldSetup()
  private var pending: DispatchWorkItem?

  func apply(_ placeholderColor: UIColor, attempts: Int = 20) {
    pending?.cancel()
    pending = nil
    for field in installedSearchFields() {
      colorPlaceholder(of: field, placeholderColor)
      SearchFieldTap.attach(to: field)
    }
    guard attempts > 1 else { return }
    let next = DispatchWorkItem { [weak self] in
      self?.apply(placeholderColor, attempts: attempts - 1)
    }
    pending = next
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: next)
  }
}

private func installedSearchFields() -> [UISearchTextField] {
  let windows = UIApplication.shared.connectedScenes
    .compactMap { $0 as? UIWindowScene }
    .flatMap(\.windows)
  var fields: [UISearchTextField] = []
  var pending = windows.compactMap(\.rootViewController)
  while let controller = pending.popLast() {
    pending += controller.children
    if let presented = controller.presentedViewController,
      presented.presentingViewController === controller
    {
      pending.append(presented)
    }
    if let field = controller.navigationItem.searchController?.searchBar.searchTextField {
      fields.append(field)
    }
  }
  return fields
}

private func colorPlaceholder(of field: UISearchTextField, _ color: UIColor) {
  guard let placeholder = field.placeholder, !placeholder.isEmpty,
    field.attributedPlaceholder?.attribute(.foregroundColor, at: 0, effectiveRange: nil)
      as? UIColor != color
  else { return }
  field.attributedPlaceholder = NSAttributedString(
    string: placeholder, attributes: [.foregroundColor: color])
}

/// UIKit's text field is 28pt tall inside a taller capsule. This makes the capsule's full height
/// focus the field, and reports that height to accessibility only while touches there arrive.
private final class SearchFieldTap: UITapGestureRecognizer, UIGestureRecognizerDelegate {
  private static let minimumHeight: CGFloat = 44
  private static let maximumHeight: CGFloat = 72
  private weak var field: UISearchTextField?

  static func attach(to field: UISearchTextField) {
    guard let area = area(around: field) else { return }
    let installed = (area.gestureRecognizers ?? []).contains {
      ($0 as? SearchFieldTap)?.field === field
    }
    guard !installed else { return }
    let tap = SearchFieldTap(field: field)
    area.addGestureRecognizer(tap)
    field.accessibilityFrameBlock = { [weak field, weak tap] in
      guard let field else { return .zero }
      return tap?.reachableFrame()
        ?? UIAccessibility.convertToScreenCoordinates(field.bounds, in: field)
    }
  }

  private init(field: UISearchTextField) {
    self.field = field
    super.init(target: nil, action: nil)
    addTarget(self, action: #selector(focusField))
    delegate = self
    cancelsTouchesInView = false
  }

  /// The nearest container that is tall enough to touch but still only as tall as one bar row.
  private static func area(around field: UISearchTextField) -> UIView? {
    var ancestor = field.superview
    while let view = ancestor, !(view is UINavigationBar), !(view is UIToolbar),
      !(view is UIWindow), view.bounds.height <= maximumHeight
    {
      if view.bounds.height >= minimumHeight { return view }
      ancestor = view.superview
    }
    return nil
  }

  @objc private func focusField() {
    guard let field, field.isEnabled, !field.isFirstResponder else { return }
    field.becomeFirstResponder()
  }

  /// Whether a touch on `target` focuses the field, through UIKit or through this recognizer.
  private func focuses(_ target: UIView) -> Bool {
    guard let field, let area = view else { return false }
    if target.isDescendant(of: field) { return true }
    guard target.isDescendant(of: area) else { return false }
    var ancestor: UIView? = target
    while let current = ancestor, current !== area {
      if current is UIControl && !field.isDescendant(of: current) { return false }
      ancestor = current.superview
    }
    return true
  }

  private func reachableFrame() -> CGRect? {
    guard isEnabled, let field, field.isEnabled, let area = view, let window = field.window,
      field.isDescendant(of: area)
    else { return nil }
    let own = field.convert(field.bounds, to: window)
    let outer = area.convert(area.bounds, to: window)
    let frame = CGRect(x: own.minX, y: outer.minY, width: own.width, height: outer.height)
    guard frame.height >= Self.minimumHeight, frame.contains(own) else { return nil }
    let inside = frame.insetBy(dx: 1, dy: 1)
    for x in [inside.minX, inside.midX, inside.maxX] {
      for y in [inside.minY, inside.maxY] {
        guard let hit = window.hitTest(CGPoint(x: x, y: y), with: nil), focuses(hit) else {
          return nil
        }
      }
    }
    return UIAccessibility.convertToScreenCoordinates(frame, in: window)
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch
  ) -> Bool {
    touch.view.map(focuses) ?? false
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool { true }
}
