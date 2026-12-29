import UIKit

/// Gives the viewer the system's bar, so Close, the counter and Share sit where they do elsewhere.
final class CrowbarImageViewerNavigation: UINavigationController {
  init(viewer: CrowbarImageViewerController) {
    super.init(rootViewController: viewer)
    // Keeps the screen below in its window, which its views and the shrink back into it rely on.
    modalPresentationStyle = .overFullScreen
    modalPresentationCapturesStatusBarAppearance = true
    overrideUserInterfaceStyle = .dark
    view.backgroundColor = .clear
    let clear = UINavigationBarAppearance()
    clear.configureWithTransparentBackground()
    navigationBar.standardAppearance = clear
    navigationBar.scrollEdgeAppearance = clear
    navigationBar.compactAppearance = clear
    navigationBar.compactScrollEdgeAppearance = clear
    setNavigationBarHidden(true, animated: false)
  }

  required init?(coder: NSCoder) { nil }

  override var childForStatusBarHidden: UIViewController? { topViewController }
  override var childForStatusBarStyle: UIViewController? { topViewController }
  override var childForHomeIndicatorAutoHidden: UIViewController? { topViewController }

  /// UIKit can lose the completion of a dismissal, but not this.
  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    DispatchQueue.main.async {
      guard self.presentingViewController == nil else { return }
      (self.viewControllers.first as? CrowbarImageViewerController)?.closeAtOnce()
    }
  }

  override func accessibilityPerformEscape() -> Bool {
    (topViewController as? CrowbarImageViewerController)?.close()
    return true
  }
}

final class CrowbarImageViewerController: UIViewController, UIScrollViewDelegate,
  UIGestureRecognizerDelegate
{
  var onPageChange: (Int) -> Void = { _ in }
  var onRetry: (Int) -> Void = { _ in }
  var onClosed: () -> Void = {}

  private var models: [ImageViewerPage]
  private var pages: [CrowbarImagePage] = []
  private var current: Int
  private let backdrop = UIView()
  private let pager = UIScrollView()
  private let dismissPan = UIPanGestureRecognizer()
  private var dragAnchor = CGPoint.zero
  private let counter = CounterView()
  /// Keeps the status bar and the bar's glass readable over a light image.
  private let shade = CAGradientLayer()
  private let shadeView = UIView()
  private var barVisible = false
  private var chromeHidden = false
  private var chromeHiddenBeforeDrag = false
  private var transitioning = true
  private var closeRequested = false
  private var laidOutSize = CGSize.zero
  private var isResizing = false
  /// The app below, which stays in its window and which VoiceOver would otherwise still read.
  private weak var covered: UIView?
  /// The thumbnail the current page came from, hidden while its image is up here.
  private weak var hiddenThumbnail: UIView?
  private let notice = NoticeView()
  private var sharedFile: SharedImageFile?
  private lazy var shareItem = UIBarButtonItem(
    systemItem: .action, primaryAction: UIAction { [weak self] _ in self?.share() })

  private static let gap: CGFloat = 20

  init(pages: [ImageViewerPage], index: Int) {
    models = pages
    current = min(max(0, index), max(0, pages.count - 1))
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { nil }

  override var prefersStatusBarHidden: Bool { chromeHidden }
  override var preferredStatusBarStyle: UIStatusBarStyle {
    closeRequested && covered?.traitCollection.userInterfaceStyle == .light
      ? .darkContent : .lightContent
  }
  override var preferredStatusBarUpdateAnimation: UIStatusBarAnimation { .fade }
  override var prefersHomeIndicatorAutoHidden: Bool { chromeHidden }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    backdrop.backgroundColor = .black
    backdrop.alpha = 0
    view.addSubview(backdrop)

    pager.isPagingEnabled = true
    pager.showsHorizontalScrollIndicator = false
    pager.showsVerticalScrollIndicator = false
    pager.contentInsetAdjustmentBehavior = .never
    pager.delegate = self
    pager.alpha = 0
    view.addSubview(pager)

    shade.colors = [UIColor(white: 0, alpha: 0.6).cgColor, UIColor.clear.cgColor]
    shadeView.layer.addSublayer(shade)
    shadeView.isUserInteractionEnabled = false
    shadeView.alpha = 0
    view.addSubview(shadeView)

    dismissPan.addTarget(self, action: #selector(handleDismissPan))
    dismissPan.delegate = self
    dismissPan.maximumNumberOfTouches = 1
    view.addGestureRecognizer(dismissPan)

    notice.alpha = 0
    notice.onRetry = { [weak self] in
      guard let self else { return }
      self.onRetry(self.current)
    }
    notice.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(notice)
    let safeArea = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      notice.centerXAnchor.constraint(equalTo: safeArea.centerXAnchor),
      notice.bottomAnchor.constraint(equalTo: safeArea.bottomAnchor, constant: -16),
    ])
    pager.panGestureRecognizer.require(toFail: dismissPan)

    for index in models.indices {
      let page = CrowbarImagePage()
      page.onRetry = { [weak self] in self?.onRetry(index) }
      page.onStep = { [weak self] step in self?.step(by: step) }
      page.scroll.panGestureRecognizer.require(toFail: dismissPan)
      pages.append(page)
      pager.addSubview(page)
    }

    let doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap))
    doubleTap.numberOfTapsRequired = 2
    doubleTap.delegate = self
    pager.addGestureRecognizer(doubleTap)
    let singleTap = UITapGestureRecognizer(target: self, action: #selector(handleSingleTap))
    singleTap.require(toFail: doubleTap)
    singleTap.delegate = self
    pager.addGestureRecognizer(singleTap)

    navigationItem.leftBarButtonItem = UIBarButtonItem(
      systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.close() })
    navigationItem.leftBarButtonItem?.accessibilityLabel = "Close"
    navigationItem.rightBarButtonItem = shareItem
    if models.count > 1 { navigationItem.titleView = counter }
    refresh()
  }

  func update(_ next: [ImageViewerPage]) {
    guard next.count == models.count else { return }
    let previous = models[current].message
    models = next
    refresh()
    if let message = next[current].message, message != previous {
      UIAccessibility.post(notification: .announcement, argument: message)
    }
  }

  /// Only the current page and those beside it hold an image. The next one comes into sight long
  /// after it became a neighbour, so paging back never shows it empty.
  private func refresh() {
    counter.text = "\(current + 1) of \(pages.count)"
    for (index, page) in pages.enumerated() {
      page.accessibilityElementsHidden = index != current
      page.isAccessibilityElement = index == current
      if abs(index - current) > 1 { page.unload() }
    }
    for index in [current, current + 1, current - 1] where pages.indices.contains(index) {
      pages[index].update(models[index], pageable: pages.count > 1)
      pages[index].sharpen()
    }
    let hasImage = pages[current].stored != nil
    notice.show(hasImage ? models[current].message : nil, retry: models[current].retry)
    if !transitioning { hideThumbnail(pages[current].stored == nil ? nil : thumbnail(current)) }
    shareItem.isEnabled =
      pages.indices.contains(current) && pages[current].stored?.original != nil
  }

  override func didReceiveMemoryWarning() {
    super.didReceiveMemoryWarning()
    for (index, page) in pages.enumerated() where index != current { page.soften() }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    backdrop.frame = view.bounds
    shadeView.frame = CGRect(
      x: 0, y: 0, width: view.bounds.width, height: view.safeAreaInsets.top + 32)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    shade.frame = shadeView.bounds
    CATransaction.commit()
    notice.maxWidth = view.safeAreaLayoutGuide.layoutFrame.width - 32
    guard view.bounds.size != laidOutSize else { return }
    laidOutSize = view.bounds.size
    // Resizing scrolls the pager, which must not move the reader to another image.
    isResizing = true
    let width = view.bounds.width + Self.gap
    pager.frame = CGRect(x: -Self.gap / 2, y: 0, width: width, height: view.bounds.height)
    for (index, page) in pages.enumerated() {
      page.transform = .identity
      page.frame = CGRect(
        x: CGFloat(index) * width + Self.gap / 2, y: 0,
        width: view.bounds.width, height: view.bounds.height)
    }
    pager.contentSize = CGSize(width: width * CGFloat(pages.count), height: view.bounds.height)
    pager.contentOffset = CGPoint(x: CGFloat(current) * width, y: 0)
    isResizing = false
  }

  // MARK: Paging

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    guard !transitioning, !isResizing, pager.bounds.width > 0 else { return }
    // Only out of sight, or the image being left would shrink under the finger.
    for page in pages where page.isZoomed && !page.frame.intersects(pager.bounds) {
      page.resetZoom(animated: false)
    }
    let index = Int((pager.contentOffset.x / pager.bounds.width).rounded())
    guard index != current, pages.indices.contains(index) else { return }
    current = index
    refresh()
    onPageChange(index)
  }

  /// Returns whether there was a page to go to.
  @discardableResult
  private func step(by offset: Int) -> Bool {
    let index = current + offset
    guard !transitioning, pages.indices.contains(index) else { return false }
    pager.setContentOffset(
      CGPoint(x: CGFloat(index) * pager.bounds.width, y: 0),
      animated: !UIAccessibility.isReduceMotionEnabled && !UIAccessibility.isVoiceOverRunning)
    if UIAccessibility.isVoiceOverRunning {
      UIAccessibility.post(notification: .screenChanged, argument: pages[index])
    }
    return true
  }

  override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
    switch direction {
    case .left: return step(by: 1)
    case .right: return step(by: -1)
    default: return false
    }
  }

  // MARK: Opening and closing

  private func thumbnail(_ index: Int) -> CrowbarImageThumbnailView? {
    guard let source = CrowbarImageThumbnailView.view(for: models[index].source),
      source.window != nil, source.window === view.window
    else { return nil }
    let frame = source.convert(source.bounds, to: view)
    return view.bounds.intersects(frame) ? source : nil
  }

  private func hideThumbnail(_ view: CrowbarImageThumbnailView?) {
    hiddenThumbnail?.isHidden = false
    hiddenThumbnail = view?.imageView
    hiddenThumbnail?.isHidden = true
  }

  private func flyingImage(of page: CrowbarImagePage) -> FlyingImage {
    let flying = FlyingImage(page.imageView)
    view.insertSubview(flying, belowSubview: shadeView)
    return flying
  }

  func animateIn() {
    guard !closeRequested else { return closeAtOnce() }
    view.layoutIfNeeded()
    covered = navigationController?.presentingViewController?.view
    covered?.accessibilityElementsHidden = true
    showBar(true)
    let page = pages[current]
    page.layoutIfNeeded()
    let source = thumbnail(current)
    if page.stored != nil { hideThumbnail(source) }
    guard page.stored != nil, let source, !UIAccessibility.isReduceMotionEnabled else {
      UIView.animate(withDuration: 0.25) {
        self.backdrop.alpha = 1
        self.pager.alpha = 1
      } completion: { _ in
        self.opened()
      }
      return
    }
    let flying = flyingImage(of: page)
    flying.cover(source)
    let target = page.imageView.convert(page.imageView.bounds, to: view)
    let animator = UIViewPropertyAnimator(duration: 0.4, dampingRatio: 0.88) {
      flying.show(in: target)
      self.backdrop.alpha = 1
    }
    animator.addCompletion { _ in
      self.pager.alpha = 1
      flying.removeFromSuperview()
      self.opened()
    }
    animator.startAnimation()
  }

  private func opened() {
    transitioning = false
    becomeFirstResponder()
    UIAccessibility.post(notification: .screenChanged, argument: pages[current])
    if closeRequested { close() }
  }

  func close(velocity: CGPoint = .zero) {
    closeRequested = true
    guard !transitioning else { return }
    transitioning = true
    guard presentedViewController == nil else { return closeAtOnce() }
    showBar(false)
    let page = pages[current]
    let source = thumbnail(current)
    guard page.stored != nil, !UIAccessibility.isReduceMotionEnabled else {
      UIView.animate(withDuration: 0.2) {
        self.view.alpha = 0
      } completion: { _ in
        self.closeAtOnce()
      }
      return
    }
    let flying = flyingImage(of: page)
    flying.show(in: page.imageView.convert(page.imageView.bounds, to: view))
    pager.isHidden = true
    guard let source, source.imageView.image != nil else {
      // Its thumbnail has scrolled away, so the image leaves the way it was thrown.
      let direction: CGFloat = velocity.y < 0 ? -1 : 1
      UIView.animate(withDuration: 0.28, delay: 0, options: .curveEaseIn) {
        flying.center.y += direction * self.view.bounds.height * 0.6
        flying.alpha = 0
        self.backdrop.alpha = 0
      } completion: { _ in
        self.closeAtOnce()
      }
      return
    }
    hideThumbnail(source)
    let target = source.convert(source.visibleFrame, to: view)
    let distance = hypot(target.midX - flying.center.x, target.midY - flying.center.y)
    let timing = UISpringTimingParameters(
      dampingRatio: 0.9,
      initialVelocity: distance > 1
        ? CGVector(
          dx: min(30, abs(velocity.x) / distance), dy: min(30, abs(velocity.y) / distance))
        : .zero)
    let animator = UIViewPropertyAnimator(duration: 0.4, timingParameters: timing)
    animator.addAnimations {
      flying.cover(source)
      self.backdrop.alpha = 0
    }
    animator.addCompletion { _ in self.closeAtOnce() }
    animator.startAnimation()
  }

  /// Ends without animation, also when the view that opened this has gone. Safe to call again.
  func closeAtOnce() {
    closeRequested = true
    transitioning = true
    let source = models.indices.contains(current) ? thumbnail(current) : nil
    hideThumbnail(nil)
    covered?.accessibilityElementsHidden = false
    covered = nil
    guard let navigation = navigationController, let presenter = navigation.presentingViewController
    else { return reportClosed() }
    // The share sheet can still be on its way in or out.
    if navigation.waitsForTransition(then: { self.closeAtOnce() }) { return }
    sharedFile = nil
    guard !navigation.isBeingDismissed else { return }
    presenter.dismiss(animated: false) {
      UIAccessibility.post(notification: .screenChanged, argument: source?.superview)
      self.reportClosed()
    }
  }

  /// Only the first report counts.
  private func reportClosed() {
    let closed = onClosed
    onClosed = {}
    closed()
  }

  // MARK: Gestures

  func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    guard recognizer === dismissPan else { return true }
    guard !transitioning, !pager.isDragging, !pager.isDecelerating, !pages[current].isZoomed
    else { return false }
    let velocity = dismissPan.velocity(in: view)
    return abs(velocity.y) > abs(velocity.x)
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch
  ) -> Bool {
    recognizer === dismissPan || !(touch.view is UIControl)
  }

  @objc private func handleDismissPan() {
    guard !transitioning else { return }
    let page = pages[current]
    let translation = dismissPan.translation(in: view)
    switch dismissPan.state {
    case .began:
      chromeHiddenBeforeDrag = chromeHidden
      let point = dismissPan.location(in: page)
      dragAnchor = CGPoint(x: point.x - page.bounds.midX, y: point.y - page.bounds.midY)
      setChromeHidden(true)
    case .changed:
      // Shrinks around the finger, so the part being held stays under it.
      let progress = min(1, abs(translation.y) / (view.bounds.height / 2))
      let scale = 1 - 0.3 * progress
      page.transform = CGAffineTransform(
        translationX: translation.x + (1 - scale) * dragAnchor.x,
        y: translation.y + (1 - scale) * dragAnchor.y
      ).scaledBy(x: scale, y: scale)
      backdrop.alpha = 1 - progress
    case .ended:
      let velocity = dismissPan.velocity(in: view)
      let flung = abs(velocity.y) > 700 && velocity.y * translation.y > 0
      let pulledBack = velocity.y * translation.y < 0 && abs(velocity.y) > 200
      if flung || (abs(translation.y) > 110 && !pulledBack) {
        close(velocity: velocity)
      } else {
        settle(page)
      }
    case .cancelled, .failed:
      settle(page)
    default:
      break
    }
  }

  private func settle(_ page: CrowbarImagePage) {
    UIViewPropertyAnimator(duration: 0.35, dampingRatio: 0.85) {
      page.transform = .identity
      self.backdrop.alpha = 1
    }.startAnimation()
    setChromeHidden(chromeHiddenBeforeDrag)
  }

  @objc private func handleDoubleTap(_ recognizer: UITapGestureRecognizer) {
    guard !transitioning else { return }
    pages[current].toggleZoom(at: recognizer.location(in: pages[current]))
  }

  @objc private func handleSingleTap() {
    guard !transitioning else { return }
    setChromeHidden(!chromeHidden)
  }

  /// Fades the bar. It also has to be truly hidden, because UIKit undoes its alpha on rotation.
  private func showBar(_ visible: Bool) {
    guard let navigation = navigationController else { return }
    barVisible = visible
    if visible, navigation.isNavigationBarHidden {
      navigation.setNavigationBarHidden(false, animated: false)
      navigation.navigationBar.alpha = 0
      view.layoutIfNeeded()
    }
    UIView.animate(withDuration: 0.22, delay: 0, options: .beginFromCurrentState) {
      navigation.navigationBar.alpha = visible ? 1 : 0
      self.shadeView.alpha = visible ? 1 : 0
      self.notice.alpha = visible ? 1 : 0
      self.setNeedsStatusBarAppearanceUpdate()
    } completion: { _ in
      if !self.barVisible { navigation.setNavigationBarHidden(true, animated: false) }
    }
  }

  private func setChromeHidden(_ hidden: Bool) {
    // VoiceOver users could not find Close again.
    let hidden = hidden && !UIAccessibility.isVoiceOverRunning
    guard chromeHidden != hidden else { return }
    chromeHidden = hidden
    showBar(!hidden)
    setNeedsUpdateOfHomeIndicatorAutoHidden()
  }

  // MARK: Sharing

  private func share() {
    guard !transitioning, presentedViewController == nil else { return }
    sharedFile = nil
    guard let image = pages[current].stored,
      let file = SharedImageFile(image, name: "Crowbar image \(current + 1)")
    else { return }
    sharedFile = file
    let sheet = UIActivityViewController(activityItems: [file.url], applicationActivities: nil)
    sheet.overrideUserInterfaceStyle = .dark
    // An iPad shows this as a popover and crashes without somewhere to point it.
    sheet.popoverPresentationController?.sourceItem = shareItem
    sheet.completionWithItemsHandler = { [weak self, weak sheet, weak file] activity, completed, _, _ in
      // Backing out of one activity returns to the sheet, which still needs the file. Refusing
      // access to photos does not: the sheet has gone by then.
      let isOpen = sheet?.presentingViewController != nil && sheet?.isBeingDismissed == false
      guard completed || activity == nil || !isOpen, let self, self.sharedFile === file else { return }
      self.sharedFile = nil
    }
    present(sheet, animated: true)
  }

  // MARK: Hardware keyboard

  override var canBecomeFirstResponder: Bool { true }

  override var keyCommands: [UIKeyCommand]? {
    // The share popover leaves the viewer in sight, but the keys are not for it then.
    guard presentedViewController == nil else { return nil }
    return [
      UIKeyCommand(
        input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(handleEscapeKey)),
      UIKeyCommand(
        input: UIKeyCommand.inputLeftArrow, modifierFlags: [], action: #selector(handleLeftKey)),
      UIKeyCommand(
        input: UIKeyCommand.inputRightArrow, modifierFlags: [], action: #selector(handleRightKey)),
    ]
  }

  @objc private func handleEscapeKey() { close() }
  @objc private func handleLeftKey() { step(by: -1) }
  @objc private func handleRightKey() { step(by: 1) }
}

/// Which image this is, on glass so it stays readable over any of them.
private final class CounterView: UIVisualEffectView {
  private let label = UILabel()

  var text: String? {
    get { label.text }
    set { label.text = newValue }
  }

  init() {
    super.init(effect: UIGlassEffect(style: .regular))
    cornerConfiguration = .capsule()
    label.font = UIFontMetrics(forTextStyle: .headline).scaledFont(
      for: .monospacedDigitSystemFont(ofSize: 15, weight: .semibold), maximumPointSize: 22)
    label.adjustsFontForContentSizeCategory = true
    label.textColor = .label
    label.accessibilityTraits = .header
    label.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(label)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14),
      label.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -14),
      label.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 7),
      label.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -7),
    ])
  }

  required init?(coder: NSCoder) { nil }
}

/// Says below a blurry image why it is not sharp.
private final class NoticeView: UIVisualEffectView {
  var onRetry: () -> Void = {}
  var maxWidth: CGFloat = 0 { didSet { if maxWidth != oldValue { wrap() } } }

  private let label = UILabel()
  private let button = UIButton(configuration: .plain())
  private let row = UIStackView()

  init() {
    let glass = UIGlassEffect(style: .regular)
    glass.isInteractive = true
    super.init(effect: glass)
    isHidden = true
    cornerConfiguration = .capsule(maximumRadius: 24)
    label.font = .preferredFont(forTextStyle: .subheadline)
    label.adjustsFontForContentSizeCategory = true
    label.textColor = .label
    label.numberOfLines = 0
    // The page already says it.
    label.isAccessibilityElement = false
    button.configuration?.baseForegroundColor = .label
    button.configuration?.contentInsets = .init(top: 0, leading: 8, bottom: 0, trailing: 8)
    button.configuration?.titleTextAttributesTransformer = .init { attributes in
      var attributes = attributes
      attributes.font = UIFontMetrics(forTextStyle: .subheadline).scaledFont(
        for: .systemFont(ofSize: 15, weight: .semibold))
      return attributes
    }
    button.addAction(UIAction { [weak self] _ in self?.onRetry() }, for: .touchUpInside)
    row.addArrangedSubview(label)
    row.addArrangedSubview(button)
    row.alignment = .center
    row.spacing = 4
    row.isLayoutMarginsRelativeArrangement = true
    row.directionalLayoutMargins = .init(top: 2, leading: 16, bottom: 2, trailing: 16)
    row.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(row)
    NSLayoutConstraint.activate([
      row.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
      row.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
      row.topAnchor.constraint(equalTo: contentView.topAnchor),
      row.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
      button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      row.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
    ])
  }

  required init?(coder: NSCoder) { nil }

  func show(_ message: String?, retry: String?) {
    isHidden = message == nil
    label.text = message
    button.isHidden = retry == nil
    button.configuration?.title = retry
    wrap()
  }

  /// Left to itself, a label keeps wrapping at the first width it was given.
  private func wrap() {
    let isTall = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
    row.axis = isTall ? .vertical : .horizontal
    let beside = isTall || button.isHidden ? 0 : button.intrinsicContentSize.width + row.spacing
    label.preferredMaxLayoutWidth = max(0, maxWidth - 32 - beside)
  }
}

extension UIViewController {
  /// UIKit can lose a presentation or dismissal that starts during another one. Returns whether there
  /// is one, and calls back after it.
  func waitsForTransition(then run: @escaping () -> Void) -> Bool {
    let transition = presentedViewController?.transitionCoordinator ?? transitionCoordinator
    return transition?.animate(alongsideTransition: nil) { _ in
      DispatchQueue.main.async(execute: run)
    } ?? false
  }
}

/// What travels between a thumbnail and the open page. It clips, because a thumbnail may show only
/// part of its image.
private final class FlyingImage: UIView {
  private let imageView = UIImageView()

  init(_ source: UIImageView) {
    super.init(frame: .zero)
    clipsToBounds = true
    imageView.image = source.image
    imageView.backgroundColor = source.backgroundColor
    imageView.contentMode = .scaleAspectFill
    imageView.clipsToBounds = true
    addSubview(imageView)
  }

  required init?(coder: NSCoder) { nil }

  func show(in rect: CGRect) {
    frame = rect
    imageView.frame = CGRect(origin: .zero, size: rect.size)
    layer.cornerRadius = 0
  }

  func cover(_ thumbnail: CrowbarImageThumbnailView) {
    let visible = thumbnail.visibleFrame
    frame = thumbnail.convert(visible, to: superview)
    imageView.frame = thumbnail.imageView.frame.offsetBy(dx: -visible.minX, dy: -visible.minY)
    layer.cornerRadius = thumbnail.visibleCornerRadius
  }
}

/// The one time an image touches the disk: a copy for the share sheet, unreadable while the device
/// is locked and deleted along with this object.
final class SharedImageFile {
  let url: URL

  private static let folder = FileManager.default.temporaryDirectory
    .appendingPathComponent("shared-images", isDirectory: true)

  init?(_ image: StoredImage, name: String) {
    guard let data = image.original else { return nil }
    let folder = Self.folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
    url = folder.appendingPathComponent(name).appendingPathExtension(for: image.type)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try data.write(to: url, options: [.atomic, .completeFileProtection])
    } catch {
      try? FileManager.default.removeItem(at: folder)
      return nil
    }
  }

  deinit { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }

  /// Clears what an app that was killed with the sheet open left behind.
  static func removeAll() { try? FileManager.default.removeItem(at: folder) }
}
