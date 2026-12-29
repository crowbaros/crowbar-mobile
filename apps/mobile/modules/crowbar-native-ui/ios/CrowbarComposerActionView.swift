import ExpoModulesCore
import UIKit

/// The composer's one trailing button. It changes between Send, Steer and Stop in place, so a touch
/// keeps the action it began on, whatever the button has become by the time the finger lifts.
final class CrowbarComposerActionView: ExpoView {
  let onAct = EventDispatcher()
  let onMenuSelect = EventDispatcher()

  var action = ""
  /// The action must not take a tap that was meant for the one it has just replaced.
  var guarded = false
  var icon = ""
  var label = ""
  var fill: UIColor = .clear
  var symbolColor: UIColor = .label
  var disabled = false
  var loading = false
  /// Expo sets this only when the items differ, so typing or streaming leaves an open menu alone.
  var menuItems: [[String: Any]] = [] {
    didSet {
      button.menu = crowbarMenu(title: "", items: menuItems) { [weak self] id in
        self?.onMenuSelect(["id": id])
      }
    }
  }
  var appearance = "light"

  private static let discSize: CGFloat = 34
  private static let settling: CFTimeInterval = 0.6

  private let button = UIButton(type: .custom)
  private let disc = UIView()
  private let symbol = UIImageView()
  private let spinner = UIActivityIndicatorView(style: .medium)
  private var shownAction: String?
  private var shownIcon = ""
  private var changedAt: CFTimeInterval = 0
  private var pressed: String?
  private var ignoresTouch = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    disc.layer.cornerRadius = Self.discSize / 2
    disc.isUserInteractionEnabled = false
    disc.accessibilityElementsHidden = true
    symbol.contentMode = .center
    spinner.hidesWhenStopped = true
    disc.addSubview(symbol)
    disc.addSubview(spinner)
    addSubview(disc)
    addSubview(button)
    button.isAccessibilityElement = true
    button.isPointerInteractionEnabled = true
    button.addTarget(self, action: #selector(began), for: .touchDown)
    button.addTarget(self, action: #selector(ended), for: .touchUpInside)
    button.addTarget(self, action: #selector(cancelled), for: [.touchUpOutside, .touchCancel])
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    button.frame = bounds
    disc.bounds = CGRect(x: 0, y: 0, width: Self.discSize, height: Self.discSize)
    disc.center = CGPoint(x: bounds.midX, y: bounds.midY)
    symbol.frame = disc.bounds
    spinner.center = CGPoint(x: disc.bounds.midX, y: disc.bounds.midY)
  }

  func sync() {
    overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light
    let animated = shownAction != nil && window != nil && !UIAccessibility.isReduceMotionEnabled
    if shownAction != action {
      if shownAction != nil { changedAt = CACurrentMediaTime() }
      shownAction = action
    }
    if shownIcon != icon {
      shownIcon = icon
      let config = UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold)
      if let image = UIImage(systemName: icon, withConfiguration: config) {
        if animated {
          symbol.setSymbolImage(image, contentTransition: .replace)
        } else {
          symbol.image = image
        }
      }
    }
    UIView.animate(withDuration: animated ? 0.2 : 0) {
      self.disc.backgroundColor = self.fill
      self.symbol.tintColor = self.symbolColor
      self.symbol.alpha = self.loading ? 0 : 1
    }
    spinner.color = symbolColor
    if loading { spinner.startAnimating() } else { spinner.stopAnimating() }
    button.isEnabled = !disabled && !loading
    if !button.isEnabled { cancelled() }
    button.accessibilityLabel = label
  }

  private var justReplaced: Bool {
    guarded && CACurrentMediaTime() - changedAt < Self.settling
  }

  @objc private func began() {
    pressed = action
    ignoresTouch = justReplaced
    disc.alpha = 0.7
  }

  @objc private func ended() {
    // VoiceOver activates the button without a touch beginning first.
    let taken = pressed ?? action
    let ignored = pressed == nil ? justReplaced : ignoresTouch
    cancelled()
    if !ignored { onAct(["action": taken]) }
  }

  @objc private func cancelled() {
    pressed = nil
    disc.alpha = 1
  }
}
