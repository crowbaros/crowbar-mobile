import ExpoModulesCore
import UIKit

private final class HighlightTrackingButton: UIButton {
  var onHighlightChange: ((Bool) -> Void)?

  override var isHighlighted: Bool {
    didSet {
      if isHighlighted != oldValue {
        onHighlightChange?(isHighlighted)
      }
    }
  }
}

final class CrowbarMenuButtonView: ExpoView {
  let onSelect = EventDispatcher()
  private let button = HighlightTrackingButton(type: .custom)

  var menuTitle = "" { didSet { if menuTitle != oldValue { rebuildMenu() } } }
  var items: [[String: Any]] = [] { didSet { rebuildMenu() } }

  var appearance = "light" {
    didSet {
      overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light
    }
  }

  var disabled = false {
    didSet {
      guard disabled != oldValue else { return }
      button.isEnabled = !disabled
      updateTraits()
      updateHighlight(false)
    }
  }

  var heading = false { didSet { if heading != oldValue { updateTraits() } } }

  var accessibilityLabelText = "" {
    didSet {
      guard accessibilityLabelText != oldValue else { return }
      button.accessibilityLabel = accessibilityLabelText
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    overrideUserInterfaceStyle = .light
    button.backgroundColor = .clear
    button.layer.cornerRadius = 10
    button.layer.cornerCurve = .continuous
    button.showsMenuAsPrimaryAction = true
    button.isAccessibilityElement = true
    button.accessibilityTraits = .button
    button.onHighlightChange = { [weak self] highlighted in
      self?.updateHighlight(highlighted)
    }
    addSubview(button)
  }

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if subview !== button {
      bringSubviewToFront(button)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if button.frame != bounds {
      button.frame = bounds
    }
    bringSubviewToFront(button)
  }

  private func updateTraits() {
    var traits: UIAccessibilityTraits = .button
    if heading { traits.insert(.header) }
    if disabled { traits.insert(.notEnabled) }
    button.accessibilityTraits = traits
  }

  private func updateHighlight(_ highlighted: Bool) {
    button.backgroundColor =
      highlighted && !disabled ? UIColor.label.withAlphaComponent(0.08) : .clear
  }

  private func makeAction(_ item: [String: Any]) -> UIAction? {
    guard let id = item["id"] as? String, let title = item["title"] as? String else { return nil }
    let subtitle = item["subtitle"] as? String
    let iconName = item["icon"] as? String
    let selected = item["selected"] as? Bool ?? false
    let destructive = item["destructive"] as? Bool ?? false
    let itemDisabled = item["disabled"] as? Bool ?? false

    var attributes: UIMenuElement.Attributes = []
    if destructive { attributes.insert(.destructive) }
    if itemDisabled { attributes.insert(.disabled) }

    let image = iconName.flatMap { name -> UIImage? in
      guard !name.isEmpty else { return nil }
      return UIImage(systemName: name)
    }

    return UIAction(
      title: title,
      subtitle: subtitle,
      image: image,
      attributes: attributes,
      state: selected ? .on : .off
    ) { [weak self] _ in
      self?.onSelect(["id": id])
    }
  }

  private func rebuildMenu() {
    var elements: [UIMenuElement] = []
    var currentSection: String?
    var sectionActions: [UIAction] = []

    func flushSection() {
      guard let section = currentSection, !sectionActions.isEmpty else { return }
      let title = section == "_divider" ? "" : section
      elements.append(UIMenu(title: title, options: .displayInline, children: sectionActions))
      currentSection = nil
      sectionActions = []
    }

    for item in items {
      guard let action = makeAction(item) else { continue }
      let section = (item["section"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      if let section, !section.isEmpty {
        if currentSection != section {
          flushSection()
          currentSection = section
        }
        sectionActions.append(action)
      } else {
        flushSection()
        elements.append(action)
      }
    }
    flushSection()

    button.menu = elements.isEmpty ? nil : UIMenu(title: menuTitle, children: elements)
  }
}
