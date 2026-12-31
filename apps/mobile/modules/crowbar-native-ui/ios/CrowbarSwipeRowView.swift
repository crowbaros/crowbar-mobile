import ExpoModulesCore
import UIKit

struct SwipeRowAction: Record {
  @Field var id = ""
  @Field var label = ""
  @Field var icon = ""
  @Field var background: UIColor?
  @Field var foreground: UIColor?
}

/// Draws a symbol without becoming an image element of its own inside the button.
private final class SwipeActionGlyph: UIView {
  private let image: UIImage?

  init(symbol: String, color: UIColor) {
    image = UIImage(
      systemName: symbol,
      withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
    )?.withTintColor(color, renderingMode: .alwaysOriginal)
    super.init(frame: .zero)
    isOpaque = false
    isUserInteractionEnabled = false
    contentMode = .center
  }

  required init?(coder: NSCoder) { nil }

  override func draw(_ rect: CGRect) {
    guard let image else { return }
    image.draw(
      at: CGPoint(
        x: (bounds.width - image.size.width) / 2, y: (bounds.height - image.size.height) / 2))
  }
}

private final class SwipeActionButton: UIControl {
  private let icon: SwipeActionGlyph
  private let label = UILabel()

  init(action: SwipeRowAction) {
    let foreground = action.foreground ?? .white
    icon = SwipeActionGlyph(symbol: action.icon, color: foreground)
    super.init(frame: .zero)
    backgroundColor = action.background ?? .systemGray
    clipsToBounds = true
    isAccessibilityElement = true
    accessibilityTraits = .button
    accessibilityLabel = action.label

    let metrics = UIFontMetrics(forTextStyle: .caption1)
    label.isAccessibilityElement = false
    label.text = action.label
    label.textColor = foreground
    label.textAlignment = .center
    label.font = metrics.scaledFont(
      for: .systemFont(ofSize: 12, weight: .semibold), maximumPointSize: 16)
    addSubview(icon)
    addSubview(label)
  }

  required init?(coder: NSCoder) { nil }

  override var isHighlighted: Bool {
    didSet { alpha = isHighlighted ? 0.8 : 1 }
  }

  /// Keeps the symbol and label at their resting size while the button is squeezed or stretched.
  func layoutContent(restingWidth: CGFloat, centerX: CGFloat) {
    let labelHeight = ceil(label.font.lineHeight)
    let iconHeight: CGFloat = 22
    let top = (bounds.height - iconHeight - 4 - labelHeight) / 2
    icon.frame = CGRect(
      x: centerX - restingWidth / 2, y: top, width: restingWidth, height: iconHeight)
    label.frame = CGRect(
      x: centerX - restingWidth / 2, y: top + iconHeight + 4, width: restingWidth,
      height: labelHeight)
  }
}

/// Hosts one React row. A leftward pan slides the row to reveal its actions, a long press opens
/// its menu. The last action sits at the screen edge and is the one a full swipe performs.
final class CrowbarSwipeRowView: ExpoView, UIGestureRecognizerDelegate,
  UIContextMenuInteractionDelegate
{
  let onAction = EventDispatcher()
  let onMenuSelect = EventDispatcher()

  private static weak var openRow: CrowbarSwipeRowView?

  private let actionsView = UIView()
  private var buttons: [SwipeActionButton] = []
  private let pan = UIPanGestureRecognizer()
  private let dismissTap = UITapGestureRecognizer()
  private let haptics = UIImpactFeedbackGenerator(style: .medium)
  private weak var observedScrollView: UIScrollView?
  private var animator: UIViewPropertyAnimator?
  private var revealed: CGFloat = 0
  private var panStart: CGFloat = 0
  private var touchDownX: CGFloat = 0
  private var startsAtLeftEdge = false
  private var armed = false
  /// The row width and actions width the open position was measured against.
  private var laidOut: (width: CGFloat, actions: CGFloat) = (0, 0)
  private lazy var contextMenu = UIContextMenuInteraction(delegate: self)
  private var menuVisible = false

  var actions: [SwipeRowAction] = [] {
    didSet {
      let unchanged =
        actions.count == oldValue.count
        && zip(actions, oldValue).allSatisfy {
          $0.id == $1.id && $0.label == $1.label && $0.icon == $1.icon
            && $0.background == $1.background && $0.foreground == $1.foreground
        }
      if !unchanged { rebuildButtons() }
    }
  }

  var menuItems: [[String: Any]] = []
  var previewColor: UIColor = .clear

  var appearance = "light" {
    didSet { overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light }
  }

  var disabled = false {
    didSet {
      guard disabled != oldValue else { return }
      if disabled { close(animated: true) }
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    overrideUserInterfaceStyle = .light

    actionsView.clipsToBounds = true
    actionsView.isHidden = true
    addSubview(actionsView)

    pan.addTarget(self, action: #selector(handlePan))
    pan.delegate = self
    pan.maximumNumberOfTouches = 1
    addGestureRecognizer(pan)

    dismissTap.addTarget(self, action: #selector(handleDismissTap))
    dismissTap.delegate = self
    addGestureRecognizer(dismissTap)

    addInteraction(contextMenu)
  }

  // MARK: Layout

  /// How far the last action's full swipe may sit past the resting buttons.
  private static let fullSwipeGap: CGFloat = 24
  /// How far a finger normally moves before a pan is recognized. The row doesn't follow that part.
  private static let ordinarySlop: CGFloat = 10
  /// How close to the left edge of the window a swipe starts that is meant for the system.
  private static let edgeWidth: CGFloat = 20
  private var longestFullSwipe: CGFloat { bounds.width * 0.8 }
  private var buttonWidth: CGFloat {
    let preferred = min(116, UIFontMetrics(forTextStyle: .caption1).scaledValue(for: 84))
    // An open row has to rest short of the full swipe, or touching it again would perform one.
    let room = max(0, longestFullSwipe - Self.fullSwipeGap) / CGFloat(max(1, buttons.count))
    return min(preferred, room)
  }
  private var actionsWidth: CGFloat { buttonWidth * CGFloat(buttons.count) }
  private var fullSwipeDistance: CGFloat {
    max(bounds.width * 0.6, actionsWidth + Self.fullSwipeGap)
  }
  private var canSwipe: Bool { !disabled && !buttons.isEmpty }

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if subview !== actionsView { bringSubviewToFront(actionsView) }
  }

  /// React recycles the row's views, so a leftover shift would reappear somewhere unrelated.
  override func willRemoveSubview(_ subview: UIView) {
    super.willRemoveSubview(subview)
    guard subview !== actionsView else { return }
    // Stopping an animator writes its in-flight values, so it has to stop before the reset.
    close(animated: false)
    subview.layer.removeAllAnimations()
    subview.transform = .identity
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let geometry = (width: bounds.width, actions: actionsWidth)
    if geometry != laidOut {
      // A row left open at its old distance could rest at or past the new full swipe.
      if laidOut.width > 0 { close(animated: false) }
      laidOut = geometry
    }
    if animator == nil { applyRevealed() }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    observedScrollView?.panGestureRecognizer.removeTarget(self, action: #selector(listScrolled))
    observedScrollView = nil
    guard window != nil else {
      close(animated: false)
      // An open menu must not act on a row that is gone. React also takes a row out for a moment to
      // move it, so look again once its update is done.
      if menuVisible {
        DispatchQueue.main.async { [weak self] in
          guard let self, self.window == nil, self.menuVisible else { return }
          self.contextMenu.dismissMenu()
        }
      }
      return
    }
    var ancestor = superview
    while let view = ancestor, !(view is UIScrollView) { ancestor = view.superview }
    observedScrollView = ancestor as? UIScrollView
    observedScrollView?.panGestureRecognizer.addTarget(self, action: #selector(listScrolled))
  }

  private func rebuildButtons() {
    buttons.forEach { $0.removeFromSuperview() }
    buttons = actions.map { action in
      let button = SwipeActionButton(action: action)
      button.addAction(
        UIAction { [weak self] _ in self?.perform(action.id) }, for: .touchUpInside)
      actionsView.addSubview(button)
      return button
    }
    close(animated: false)
    // Nothing here asks for a layout, so the next one can come in the middle of a swipe. It would
    // close the row under the finger if it were the first to measure the new buttons. Their icons
    // draw only once, so they need their size now too.
    laidOut.actions = actionsWidth
    applyRevealed()
  }

  private func applyRevealed() {
    // React lays out children through bounds and center, so a transform survives its updates.
    let shift = CGAffineTransform(translationX: -revealed, y: 0)
    for view in subviews where view !== actionsView && view.transform != shift {
      view.transform = shift
    }
    let width = max(revealed, 0)
    actionsView.frame = CGRect(
      x: bounds.width - width, y: 0, width: width, height: bounds.height)
    actionsView.accessibilityElementsHidden = revealed <= 0
    guard !buttons.isEmpty else { return }
    let share = width / CGFloat(buttons.count)
    for (index, button) in buttons.enumerated() {
      let isLast = index == buttons.count - 1
      let x = isLast && armed ? 0 : share * CGFloat(index)
      let buttonFrame = CGRect(x: x, y: 0, width: width - x, height: bounds.height)
      button.frame = buttonFrame
      let visible = isLast && armed ? width : share
      let center = isLast && armed ? buttonWidth / 2 : visible / 2
      button.layoutContent(restingWidth: buttonWidth, centerX: center)
    }
  }

  private func setRevealed(_ value: CGFloat, velocity: CGFloat = 0, animated: Bool) {
    animator?.stopAnimation(true)
    animator = nil
    let distance = value - revealed
    if value > 0 { actionsView.isHidden = false }
    guard animated, window != nil, abs(distance) > 0.5 else {
      revealed = value
      applyRevealed()
      settled()
      return
    }
    let next: UIViewPropertyAnimator
    if UIAccessibility.isReduceMotionEnabled {
      next = UIViewPropertyAnimator(duration: 0.15, curve: .easeOut)
    } else {
      let relative = max(-20, min(20, velocity / distance))
      next = UIViewPropertyAnimator(
        duration: 0.42,
        timingParameters: UISpringTimingParameters(
          dampingRatio: 0.86, initialVelocity: CGVector(dx: relative, dy: 0)))
    }
    next.addAnimations {
      self.revealed = value
      self.applyRevealed()
    }
    next.addCompletion { [weak self] _ in
      self?.animator = nil
      self?.settled()
    }
    animator = next
    next.startAnimation()
  }

  private func settled() {
    if revealed <= 0 {
      actionsView.isHidden = true
      if Self.openRow === self { Self.openRow = nil }
    }
  }

  private func close(animated: Bool) {
    armed = false
    if pan.state == .began || pan.state == .changed {
      // A drag that carried on would reopen a row that is no longer tracked as open.
      pan.isEnabled = false
      pan.isEnabled = true
    }
    // An animated close may already be on its way, and restarting it would snap the row shut.
    guard revealed != 0 || (!animated && animator != nil) else {
      if animator == nil { settled() }
      return
    }
    setRevealed(0, animated: animated)
  }

  private func perform(_ id: String) {
    close(animated: true)
    onAction(["id": id])
  }

  // MARK: Pan

  @objc private func handlePan() {
    switch pan.state {
    case .began:
      if Self.openRow !== self { Self.openRow?.close(animated: true) }
      Self.openRow = self
      if animator != nil {
        // Pick the row up from where it is on screen instead of where it was heading.
        let onScreen = subviews.first { $0 !== actionsView }?.layer.presentation()?.affineTransform()
        animator?.stopAnimation(true)
        animator = nil
        revealed = -(onScreen?.tx ?? -revealed)
      }
      // A flick can cover 40pt before it is recognized, and the pan's translation leaves that out.
      let unreported = touchDownX - pan.location(in: self).x + pan.translation(in: self).x
      panStart = revealed + max(0, unreported - Self.ordinarySlop)
      actionsView.isHidden = false
      haptics.prepare()
    case .changed:
      let target = panStart - pan.translation(in: self).x
      revealed = target < 0 ? target * 0.2 : min(target, bounds.width)
      let shouldArm = target >= fullSwipeDistance
      guard shouldArm != armed else {
        applyRevealed()
        return
      }
      armed = shouldArm
      haptics.impactOccurred()
      UIView.animate(
        withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.2, delay: 0,
        options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut]
      ) { self.applyRevealed() }
    case .ended:
      // A quick flick can lift before its last movement was reported as a change.
      let distance = panStart - pan.translation(in: self).x
      if distance >= fullSwipeDistance, let primary = actions.last {
        perform(primary.id)
        return
      }
      armed = false
      let velocity = -pan.velocity(in: self).x
      let projected = revealed + velocity * 0.15
      let open = projected > actionsWidth / 2
      setRevealed(open ? actionsWidth : 0, velocity: velocity, animated: true)
    case .cancelled, .failed:
      close(animated: true)
    default:
      break
    }
  }

  @objc private func listScrolled(_ recognizer: UIPanGestureRecognizer) {
    if recognizer.state == .began { close(animated: true) }
  }

  @objc private func handleDismissTap() {
    Self.openRow?.close(animated: true)
  }

  /// While any row is open, a tap on a row's content only closes it, as in system lists.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    guard let hit, event?.type == .touches, let open = Self.openRow, open.revealed > 0 else {
      return hit
    }
    return hit.isDescendant(of: actionsView) ? hit : self
  }

  /// React's touch handler ignores recognizers inside its own surface, so it is told directly.
  private func cancelReactTouches() {
    var ancestor: UIView? = self
    while let view = ancestor {
      for recognizer in view.gestureRecognizers ?? []
      where recognizer.isEnabled
        && NSStringFromClass(type(of: recognizer)).hasSuffix("SurfaceTouchHandler")
      {
        recognizer.isEnabled = false
        recognizer.isEnabled = true
      }
      ancestor = view.superview
    }
  }

  // MARK: Gesture arbitration

  override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    guard recognizer === pan else { return super.gestureRecognizerShouldBegin(recognizer) }
    guard !menuVisible else { return false }
    let velocity = pan.velocity(in: self)
    guard abs(velocity.x) > abs(velocity.y) * 0.5 else { return false }
    // A sideways or diagonal drag is no tap that opens the thread, even if this row cannot use it.
    cancelReactTouches()
    guard abs(velocity.x) > abs(velocity.y) * 1.2 else { return false }
    return canSwipe && (velocity.x < 0 || revealed > 0)
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch
  ) -> Bool {
    if recognizer === pan {
      // A second finger must not change where the first one is said to have started.
      guard pan.numberOfTouches == 0 else { return false }
      touchDownX = touch.location(in: self).x
      startsAtLeftEdge = touch.location(in: nil).x < Self.edgeWidth
    }
    guard recognizer === dismissTap else { return true }
    guard let open = Self.openRow, open.revealed > 0 else { return false }
    return touch.view.map { !$0.isDescendant(of: actionsView) } ?? true
  }

  /// UIKit's gestures that show and hide a floating sidebar, or go back, are edge pans by their class
  /// but start anywhere. They come after the row, unless the swipe really starts at the edge.
  private func givesWay(to other: UIGestureRecognizer) -> Bool {
    startsAtLeftEdge && (other as? UIScreenEdgePanGestureRecognizer)?.edges == .left
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer,
    shouldRequireFailureOf other: UIGestureRecognizer
  ) -> Bool {
    recognizer === pan && givesWay(to: other)
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy other: UIGestureRecognizer
  ) -> Bool {
    guard recognizer === pan else { return false }
    return other === observedScrollView?.panGestureRecognizer
      || (other is UIScreenEdgePanGestureRecognizer && !givesWay(to: other))
  }

  // MARK: Context menu

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard !disabled, revealed <= 0, Self.openRow == nil, !menuItems.isEmpty else { return nil }
    let items = menuItems
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      crowbarMenu(title: "", items: items) { id in self?.onMenuSelect(["id": id]) }
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    menuPreview()
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    dismissalPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    menuPreview()
  }

  /// UIKit adds its lifted copy to the target's container, by default the row's superview. React
  /// removes that view's children by index and crashes on one it did not add, so the window hosts it.
  private func menuPreview() -> UITargetedPreview? {
    guard let window, let superview else { return nil }
    let parameters = UIPreviewParameters()
    parameters.backgroundColor = previewColor
    parameters.visiblePath = UIBezierPath(roundedRect: bounds, cornerRadius: 14)
    let target = UIPreviewTarget(
      container: window, center: superview.convert(center, to: window))
    return UITargetedPreview(view: self, parameters: parameters, target: target)
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    menuVisible = true
    cancelReactTouches()
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    menuVisible = false
  }
}
