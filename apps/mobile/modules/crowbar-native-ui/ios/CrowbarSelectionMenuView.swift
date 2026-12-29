import ExpoModulesCore
import UIKit

/// Adds one action to the system menu of any text selected inside it. UIKit asks every responder above
/// the text for its actions, so the text views keep their own gestures, selection and menu.
final class CrowbarSelectionMenuView: ExpoView {
  let onSelect = EventDispatcher()
  var title = ""

  override func buildMenu(with builder: any UIMenuBuilder) {
    super.buildMenu(with: builder)
    guard builder.system == .context, !title.isEmpty else { return }
    let action = UIAction(title: title, image: UIImage(systemName: "doc.on.doc")) { [weak self] _ in
      self?.onSelect([:])
    }
    // Inside the standard menu it sits right after Copy. As a menu of its own it would land behind an arrow.
    builder.insertChild(UIMenu(options: .displayInline, children: [action]), atEndOfMenu: .standardEdit)
  }
}
