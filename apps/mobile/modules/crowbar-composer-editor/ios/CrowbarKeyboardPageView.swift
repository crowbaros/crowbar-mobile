import ExpoModulesCore
import UIKit

/// Keeps a dock on the keyboard and the scroll view behind it clear of both.
///
/// UIKit lays this view out inside the keyboard's own animation, and on every step of a drag that
/// dismisses it, so whatever is placed here moves with the keyboard.
final class CrowbarKeyboardPageView: ExpoView {
  let onDockChange = EventDispatcher()

  private static let restingGap: CGFloat = 8

  /// Constrained to the guide, which is what makes a moving keyboard lay this view out.
  private let edge = UIView()
  private var keyboard: CGFloat = 0
  private var reported: (bottom: CGFloat, room: CGFloat)?
  private var placed: Placed?
  fileprivate weak var dock: CrowbarDockView?
  fileprivate weak var content: CrowbarUnderDockView?

  private struct Placed {
    let page: CGSize
    let keyboard: CGFloat
    let dock: CGFloat
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    edge.isUserInteractionEnabled = false
    edge.isHidden = true
    edge.translatesAutoresizingMaskIntoConstraints = false
    addSubview(edge)
    NSLayoutConstraint.activate([
      edge.topAnchor.constraint(equalTo: keyboardLayoutGuide.topAnchor),
      edge.bottomAnchor.constraint(equalTo: bottomAnchor),
      edge.leadingAnchor.constraint(equalTo: leadingAnchor),
      edge.widthAnchor.constraint(equalToConstant: 0),
    ])
    // A field can take over a keyboard that is already up, which moves nothing.
    for name in [
      UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification,
    ] {
      NotificationCenter.default.addObserver(
        self, selector: #selector(setNeedsLayout), name: name, object: nil)
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    place()
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  func place() {
    guard window != nil, bounds.height > 0 else { return }
    let floor = bounds.height - safeAreaInsets.bottom
    let height = max(0, floor - keyboardLayoutGuide.layoutFrame.minY)
    // A keyboard that rises for a sheet or an alert is not this page's, but one that leaves is.
    if height < keyboard || (height > keyboard && ownsKeyboard) { keyboard = height }
    let bottom = floor - max(keyboard, Self.restingGap)
    var top = floor - keyboard
    if let dock, dock.bounds.height > 0 {
      dock.place(bottom: bottom, in: self)
      dock.fadeEdge(of: content?.scrollView)
      top = bottom - dock.bounds.height
    }
    // A drag starts to move the keyboard as it reaches the dock, not the keys below it.
    let padding = dock?.bounds.height ?? 0
    if keyboardLayoutGuide.keyboardDismissPadding != padding {
      keyboardLayoutGuide.keyboardDismissPadding = padding
    }
    let before = placed
    placed = Placed(page: bounds.size, keyboard: keyboard, dock: padding)
    // The keyboard and a rotation bring an animation of their own. A dock that grows does not.
    var growth: CGFloat = 0
    if let before, before.dock > 0, padding > 0, before.page == bounds.size,
      before.keyboard == keyboard
    {
      growth = padding - before.dock
    }
    content?.cover(from: top, in: self, dockGrowth: growth)
    report(bottom: bounds.height - bottom, room: bottom)
  }

  /// The app hears where things come to rest. A drag has not come to rest before it is let go.
  private func report(bottom: CGFloat, room: CGFloat) {
    guard content?.isDragged != true else { return }
    if let reported, reported == (bottom, room) { return }
    reported = (bottom, room)
    onDockChange(["bottom": bottom, "room": room])
  }

  private var ownsKeyboard: Bool {
    guard let field = FirstResponder.current(), field.window === window else { return false }
    return field.presenter === presenter
  }
}

/// What floats above the keyboard. React lays it out where it last came to rest, and the transform
/// covers the distance to where it belongs now.
final class CrowbarDockView: ExpoView {
  private weak var page: CrowbarKeyboardPageView?

  private let edgeEffect = UIScrollEdgeElementContainerInteraction()

  /// React moves the view without laying it out.
  override var center: CGPoint {
    didSet { if center != oldValue { page?.setNeedsLayout() } }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else { return }
    page = enclosingPage
    page?.dock = self
    page?.setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    page?.place()
  }

  /// Text that scrolls out below the dock softens there, as it does below a system bar.
  fileprivate func fadeEdge(of scrollView: UIScrollView?) {
    guard edgeEffect.scrollView !== scrollView else { return }
    edgeEffect.edge = .bottom
    edgeEffect.scrollView = scrollView
    if edgeEffect.view == nil { addInteraction(edgeEffect) }
  }

  fileprivate func place(bottom: CGFloat, in page: UIView) {
    guard let superview else { return }
    let target = superview.convert(CGPoint(x: 0, y: bottom), from: page).y
    let shift = CGAffineTransform(translationX: 0, y: target - center.y - bounds.height / 2)
    if transform != shift { transform = shift }
  }
}

enum UnderDockRest: String, Enumerable {
  case start
  case center
  case end
}

/// Holds the scroll view that runs behind the dock. Its insets leave out what the dock and the
/// keyboard cover, and its offset follows them.
///
/// A list that follows its end stays there: whatever changes size, `fit` moves the offset to the new
/// end in the same layout pass. Only a scroll away from the end stops that, or the list itself.
final class CrowbarUnderDockView: ExpoView {
  let onCoveredChange = EventDispatcher()

  private weak var page: CrowbarKeyboardPageView?
  fileprivate private(set) weak var scrollView: UIScrollView?
  private var watches: [NSKeyValueObservation] = []
  private var covered: CGFloat = 0
  /// The last two heights the list was told. It scrolls to the end by the one it knows.
  private var told: [CGFloat] = []
  private var fitted: Fit?
  private var atEnd = true
  private var offset: CGFloat = 0

  private struct Fit: Equatable {
    let height: CGFloat
    let content: CGFloat
    let covered: CGFloat
    let rest: UnderDockRest
  }

  /// Where content that is shorter than the room for it comes to rest.
  var rest = UnderDockRest.start { didSet { if rest != oldValue { setNeedsLayout() } } }

  /// The list means to stay at its end, which it doesn't while it holds a turn in place.
  var followsEnd = false

  /// The finger has the scroll offset, and the keyboard with it.
  var isDragged: Bool { scrollView?.isDragging == true }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else { return }
    page = enclosingPage
    page?.content = self
    page?.setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if scrollView?.isDescendant(of: self) != true {
      detach()
      attach()
    }
    page?.place()
  }

  override func willRemoveSubview(_ subview: UIView) {
    super.willRemoveSubview(subview)
    // What floats over the scroll view comes and goes too.
    guard let scrollView, scrollView.isDescendant(of: subview) || !scrollView.isDescendant(of: self)
    else { return }
    detach()
    setNeedsLayout()
  }

  private func attach() {
    scrollView = firstScrollView(in: self)
    guard let scrollView else { return }
    scrollView.automaticallyAdjustsScrollIndicatorInsets = false
    fitted = nil
    atEnd = true
    watches = [
      scrollView.observe(\.contentSize) { [weak self] _, _ in self?.setNeedsLayout() },
      scrollView.observe(\.contentOffset) { [weak self] _, _ in self?.scrolled() },
    ]
    scrollView.panGestureRecognizer.addTarget(self, action: #selector(dragged))
  }

  /// React Native hands the scroll view to another screen later, and resets everything but these.
  private func detach() {
    watches = []
    guard let scrollView else { return }
    scrollView.panGestureRecognizer.removeTarget(self, action: #selector(dragged))
    scrollView.automaticallyAdjustsScrollIndicatorInsets = true
    scrollView.verticalScrollIndicatorInsets = .zero
    self.scrollView = nil
  }

  @objc private func dragged(_ pan: UIPanGestureRecognizer) {
    guard pan.state == .ended || pan.state == .cancelled else { return }
    // The pan ends just before the scroll view stops dragging.
    DispatchQueue.main.async { [weak self] in self?.page?.setNeedsLayout() }
  }

  fileprivate func cover(from line: CGFloat, in page: UIView, dockGrowth: CGFloat) {
    covered = max(0, bounds.height - convert(CGPoint(x: 0, y: line), from: page).y)
    if !isDragged, told.last != covered {
      told = told.suffix(1) + [covered]
      onCoveredChange(["covered": covered])
    }
    fit(dockGrowth: dockGrowth)
  }

  /// Shows the turns on their way while the offset is already where they will rest, so the list and
  /// text that streams in can move it meanwhile. It keeps time with the composer's own animation in
  /// `CrowbarComposerCapsuleView`.
  private func glide(_ scrollView: UIScrollView, by distance: CGFloat) {
    guard distance != 0, !UIAccessibility.isReduceMotionEnabled else { return }
    let animation = CABasicAnimation(keyPath: "bounds.origin.y")
    animation.fromValue = -distance
    animation.toValue = 0
    animation.isAdditive = true
    animation.duration = 0.26
    animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    scrollView.layer.add(animation, forKey: nil)
  }

  private var end: CGFloat { end(above: covered) }

  private func end(above covered: CGFloat) -> CGFloat {
    guard let scrollView else { return 0 }
    return scrollView.contentSize.height + covered - scrollView.bounds.height
  }

  /// Only for the geometry it was fitted to, because content changes size before its offset follows.
  private func scrolled() {
    guard let scrollView, fitted == geometry(of: scrollView) else { return }
    let before = offset
    offset = scrollView.contentOffset.y
    if offset >= end - 1 {
      atEnd = true
    } else if atEnd, followsEnd, !scrollView.isDragging, !scrollView.isDecelerating,
      told.contains(where: { abs(offset - end(above: $0)) < 1 })
    {
      scrollView.contentOffset.y = end
    } else if offset < before || scrollView.isDragging || scrollView.isDecelerating {
      atEnd = false
    }
  }

  private func geometry(of scrollView: UIScrollView) -> Fit {
    Fit(
      height: scrollView.bounds.height, content: scrollView.contentSize.height, covered: covered,
      rest: rest)
  }

  private func fit(dockGrowth: CGFloat) {
    guard let scrollView, scrollView.bounds.height > 0 else { return }
    let now = geometry(of: scrollView)
    guard now != fitted else { return }
    let before = scrollView.contentOffset.y
    let spare = max(0, -end)
    let moved = now.covered != fitted?.covered
    var inset = scrollView.contentInset
    let top: CGFloat
    switch rest {
    case .start: top = 0
    case .center: top = spare / 2
    // The list aligns its own content, so this only bridges the time until it hears of a move.
    case .end: top = moved ? spare : min(spare, inset.top)
    }
    inset.top = top
    inset.bottom = covered
    // The list doesn't follow while it holds a turn, but the keyboard must not cover its last lines.
    let wasLast = fitted.map {
      $0.content == now.content && before >= $0.content + $0.covered - $0.height - 1
    }
    // UIKit may move the offset to fit the insets, which is not a scroll.
    fitted = nil
    if scrollView.contentInset != inset { scrollView.contentInset = inset }
    if scrollView.verticalScrollIndicatorInsets.bottom != covered {
      scrollView.verticalScrollIndicatorInsets.bottom = covered
    }
    // The finger, or the bounce after it, already moves toward these insets.
    if !isDragged, moved || !scrollView.isDecelerating {
      let last = max(-top, end)
      let stays = rest == .end && (followsEnd ? atEnd : moved && wasLast == true)
      let target = stays ? last : min(max(before, -top), last)
      if scrollView.contentOffset.y != target { scrollView.contentOffset.y = target }
      // At the end the turns rest on the dock, even if one arrives as the dock changes. As a turn ends
      // the last one can grow by just what the dock lost, and then nothing has to move. That can
      // take two passes, so what counts is what was last on screen.
      let range = min(0, dockGrowth)...max(0, dockGrowth)
      let shown = min(max(target - before, range.lowerBound), range.upperBound)
      let drawn = scrollView.layer.presentation()?.bounds.origin.y ?? before
      let settled = abs(target - drawn) < 1
      glide(scrollView, by: !stays ? shown : settled ? 0 : dockGrowth)
    }
    fitted = now
    offset = scrollView.contentOffset.y
    if isDragged || offset >= end - 1 { atEnd = offset >= end - 1 }
  }
}

private func firstScrollView(in view: UIView) -> UIScrollView? {
  var level = view.subviews
  while !level.isEmpty {
    for case let found as UIScrollView in level { return found }
    level = level.flatMap(\.subviews)
  }
  return nil
}

extension UIView {
  /// What the screen or the alert that this view is on was presented by.
  fileprivate var presenter: UIViewController? {
    var responder: UIResponder? = self
    while let current = responder {
      if let controller = current as? UIViewController { return controller.presentingViewController }
      responder = current.next
    }
    return nil
  }

  fileprivate var enclosingPage: CrowbarKeyboardPageView? {
    var view = superview
    while let current = view {
      if let page = current as? CrowbarKeyboardPageView { return page }
      view = current.superview
    }
    return nil
  }
}

/// UIKit has no public way to ask for it, but sends it any action without a target.
private enum FirstResponder {
  fileprivate static weak var found: UIView?

  static func current() -> UIView? {
    found = nil
    // Naming a sender would find that instead while nothing has focus.
    UIApplication.shared.sendAction(
      #selector(UIView.crowbarReportFirstResponder), to: nil, from: nil, for: nil)
    return found
  }
}

extension UIView {
  @objc fileprivate func crowbarReportFirstResponder() { FirstResponder.found = self }
}
