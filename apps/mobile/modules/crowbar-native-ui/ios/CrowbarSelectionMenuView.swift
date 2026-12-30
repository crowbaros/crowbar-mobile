import ExpoModulesCore
import UIKit

/// Adds actions to the system menu of any text selected inside it. UIKit asks every responder above
/// the text for its actions, so the text views keep their own gestures, selection and menu.
final class CrowbarSelectionMenuView: ExpoView {
  let onSelect = EventDispatcher()
  let onQuote = EventDispatcher()
  /// For the whole text. Empty when there is nothing whole to act on yet.
  var title = ""
  /// For the selected passage. Empty where nothing can be quoted.
  var quoteTitle = ""

  override func buildMenu(with builder: any UIMenuBuilder) {
    super.buildMenu(with: builder)
    guard builder.system == .context else { return }
    var actions: [UIAction] = []
    if !quoteTitle.isEmpty, let passage = selectedPassage() {
      actions.append(
        UIAction(title: quoteTitle, image: UIImage(systemName: "text.quote")) { [weak self] _ in
          self?.onQuote(["text": self?.selectedPassage() ?? passage])
        })
    }
    if !title.isEmpty {
      actions.append(
        UIAction(title: title, image: UIImage(systemName: "doc.on.doc")) { [weak self] _ in
          self?.onSelect([:])
        })
    }
    guard !actions.isEmpty else { return }
    // Inside the standard menu it sits right after Copy. As a menu of its own it would land behind an arrow.
    builder.insertChild(UIMenu(options: .displayInline, children: actions), atEndOfMenu: .standardEdit)
  }

  /// Selecting makes even a read-only text view the first responder.
  private func selectedPassage() -> String? {
    guard let textView = Self.selecting(in: self), let range = textView.selectedTextRange,
      let text = textView.text(in: range)
    else { return nil }
    let passage = text.replacingOccurrences(of: "\u{2028}", with: "\n")
      .replacingOccurrences(of: "\u{FFFC}", with: "")
    return passage.allSatisfy(\.isWhitespace) ? nil : passage
  }

  private static func selecting(in view: UIView) -> UITextView? {
    if let textView = view as? UITextView, textView.isFirstResponder { return textView }
    for child in view.subviews {
      if let found = selecting(in: child) { return found }
    }
    return nil
  }
}
