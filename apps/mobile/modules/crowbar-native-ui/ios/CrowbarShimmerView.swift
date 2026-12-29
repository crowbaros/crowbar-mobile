import ExpoModulesCore
import UIKit

/// Sweeps a highlight across its content with a gradient mask. Core Animation runs the sweep in the
/// render server, so it costs no JS or main thread work. It runs only while the content is on
/// screen, the app is in front and Reduce Motion is off.
final class CrowbarShimmerView: ExpoView {
  private static let animationKey = "shimmer"
  private static let restingAlpha: CGFloat = 0.6
  private static let sweep: CFTimeInterval = 1.4
  private static let cycle: CFTimeInterval = 2.6

  private let content = UIView()
  private let gradient = CAGradientLayer()
  private var scrollObservations: [NSKeyValueObservation] = []
  private let scrollViews = NSHashTable<UIScrollView>.weakObjects()

  var active = false {
    didSet {
      guard active != oldValue else { return }
      observeScrolling()
      update()
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    addSubview(content)
    gradient.startPoint = CGPoint(x: 0, y: 0.5)
    gradient.endPoint = CGPoint(x: 1, y: 0.5)
    let resting = UIColor.black.withAlphaComponent(Self.restingAlpha).cgColor
    gradient.colors = [resting, UIColor.black.cgColor, resting]
    gradient.locations = [-0.6, -0.3, 0]

    let center = NotificationCenter.default
    for name in [
      UIAccessibility.reduceMotionStatusDidChangeNotification,
      UIApplication.didBecomeActiveNotification,
      UIApplication.didEnterBackgroundNotification,
    ] {
      center.addObserver(self, selector: #selector(environmentChanged), name: name, object: nil)
    }
  }

  override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
    content.insertSubview(childComponentView, at: index)
  }

  override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
    childComponentView.removeFromSuperview()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    content.frame = bounds
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradient.frame = content.bounds
    CATransaction.commit()
    update()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    observeScrolling()
    update()
  }

  @objc private func environmentChanged() { update() }

  private func observeScrolling() {
    scrollObservations = []
    scrollViews.removeAllObjects()
    guard active, window != nil else { return }
    var ancestor = superview
    while let view = ancestor {
      if let scrollView = view as? UIScrollView {
        scrollViews.add(scrollView)
        scrollObservations.append(
          scrollView.observe(\.contentOffset) { [weak self] _, _ in self?.update() })
        scrollObservations.append(
          scrollView.observe(\.contentSize) { [weak self] _, _ in self?.update() })
      }
      ancestor = view.superview
    }
  }

  private var onScreen: Bool {
    guard window != nil, !bounds.isEmpty else { return false }
    return scrollViews.allObjects.allSatisfy { $0.bounds.intersects(convert(bounds, to: $0)) }
  }

  private func update() {
    let runs =
      active && !UIAccessibility.isReduceMotionEnabled
      && UIApplication.shared.applicationState != .background && onScreen
    let running = gradient.animation(forKey: Self.animationKey) != nil
    guard runs != running || (content.layer.mask != nil) != runs else { return }
    guard runs else {
      gradient.removeAnimation(forKey: Self.animationKey)
      content.layer.mask = nil
      return
    }
    content.layer.mask = gradient
    let move = CABasicAnimation(keyPath: "locations")
    move.fromValue = [-0.6, -0.3, 0]
    move.toValue = [1, 1.3, 1.6]
    move.duration = Self.sweep
    move.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    move.fillMode = .forwards
    let group = CAAnimationGroup()
    group.animations = [move]
    group.duration = Self.cycle
    group.repeatCount = .infinity
    gradient.add(group, forKey: Self.animationKey)
  }
}
