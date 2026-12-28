import ExpoModulesCore
import UIKit

final class CrowbarSegmentedControlView: ExpoView {
  let onSelectionChange = EventDispatcher()
  private let control = UISegmentedControl()

  var labels: [String] = [] {
    didSet {
      guard labels != oldValue else { return }
      control.removeAllSegments()
      for (index, label) in labels.enumerated() {
        control.insertSegment(withTitle: label, at: index, animated: false)
      }
      updateSelection()
    }
  }

  var selectedIndex = -1 { didSet { updateSelection() } }

  var trackColor: UIColor = .secondarySystemBackground {
    didSet {
      if trackColor != oldValue { control.backgroundColor = trackColor }
    }
  }

  var selectedColor: UIColor = .secondarySystemFill {
    didSet {
      if selectedColor != oldValue { control.selectedSegmentTintColor = selectedColor }
    }
  }

  var textColor: UIColor = .label {
    didSet {
      if textColor != oldValue { updateColors() }
    }
  }

  var mutedColor: UIColor = .secondaryLabel {
    didSet {
      if mutedColor != oldValue { updateColors() }
    }
  }

  var appearance = "light" {
    didSet {
      guard appearance != oldValue else { return }
      overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light
    }
  }

  var disabled = false {
    didSet {
      guard disabled != oldValue else { return }
      control.isEnabled = !disabled
      alpha = disabled ? 0.5 : 1.0
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addSubview(control)
    control.addTarget(self, action: #selector(selectionChanged), for: .valueChanged)
    updateColors()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard control.frame != bounds else { return }
    UIView.performWithoutAnimation {
      control.frame = bounds
    }
  }

  private func updateSelection() {
    let index = labels.indices.contains(selectedIndex) ? selectedIndex : UISegmentedControl.noSegment
    guard control.selectedSegmentIndex != index else { return }
    UIView.performWithoutAnimation {
      control.selectedSegmentIndex = index
      control.layoutIfNeeded()
    }
  }

  private func updateColors() {
    let font = UIFontMetrics(forTextStyle: .subheadline).scaledFont(
      for: UIFont.systemFont(ofSize: 14, weight: .semibold),
      maximumPointSize: 20
    )
    control.setTitleTextAttributes([.foregroundColor: mutedColor, .font: font], for: .normal)
    control.setTitleTextAttributes([.foregroundColor: textColor, .font: font], for: .selected)
  }

  @objc private func selectionChanged() {
    onSelectionChange(["index": control.selectedSegmentIndex])
  }
}
