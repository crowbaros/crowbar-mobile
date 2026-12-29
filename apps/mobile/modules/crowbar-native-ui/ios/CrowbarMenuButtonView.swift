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

  private func rebuildMenu() {
    button.menu = crowbarMenu(title: menuTitle, items: items) { [weak self] id in
      self?.onSelect(["id": id])
    }
  }
}
