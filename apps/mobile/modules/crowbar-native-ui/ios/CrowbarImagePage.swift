import UIKit

/// One zoomable image in the viewer, or the progress or message that stands in for it. At rest the
/// image never exceeds the page, so a vertical drag has nothing to scroll and reaches the viewer.
final class CrowbarImagePage: UIView, UIScrollViewDelegate {
  let scroll = UIScrollView()
  let imageView = UIImageView()
  var onRetry: () -> Void = {}
  var onStep: (Int) -> Void = { _ in }

  private(set) var stored: StoredImage?
  private var model = ImageViewerPage()
  private var decoding: DispatchWorkItem?
  private var decodes = 0
  private var isFull = false
  private let spinner = UIActivityIndicatorView(style: .large)
  private var spinnerDelay: DispatchWorkItem?
  private let message = UIStackView()
  private let messageLabel = UILabel()
  private let retryButton = UIButton(configuration: .gray())
  private var laidOutSize = CGSize.zero

  override init(frame: CGRect) {
    super.init(frame: frame)
    scroll.delegate = self
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.decelerationRate = .fast
    scroll.alwaysBounceVertical = false
    scroll.alwaysBounceHorizontal = false
    addSubview(scroll)
    imageView.contentMode = .scaleAspectFill
    imageView.clipsToBounds = true
    scroll.addSubview(imageView)

    spinner.color = .white
    addSubview(spinner)

    let icon = UIImageView(
      image: UIImage(
        systemName: "photo",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 32, weight: .regular)))
    icon.tintColor = .secondaryLabel
    messageLabel.font = .preferredFont(forTextStyle: .body)
    messageLabel.adjustsFontForContentSizeCategory = true
    messageLabel.textColor = .label
    messageLabel.textAlignment = .center
    messageLabel.numberOfLines = 0
    retryButton.configuration?.cornerStyle = .capsule
    retryButton.configuration?.baseForegroundColor = .label
    retryButton.addAction(UIAction { [weak self] _ in self?.onRetry() }, for: .touchUpInside)
    retryButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
    message.axis = .vertical
    message.alignment = .center
    message.spacing = 16
    message.isHidden = true
    for view in [icon, messageLabel, retryButton] { message.addArrangedSubview(view) }
    addSubview(message)

    isAccessibilityElement = true
  }

  required init?(coder: NSCoder) { nil }

  func update(_ next: ImageViewerPage, pageable: Bool) {
    model = next
    if let id = next.image {
      // JS can let go of an image just before it names the one that replaces it.
      if let image = CrowbarImageStore.shared[id], image !== stored { show(image) }
    } else if stored != nil {
      unload()
    }
    let waiting = stored == nil && next.message == nil
    message.isHidden = stored != nil || next.message == nil
    messageLabel.text = next.message
    retryButton.isHidden = next.retry == nil
    retryButton.configuration?.title = next.retry
    showSpinner(waiting)

    accessibilityLabel = next.label
    accessibilityValue = next.message ?? (waiting ? "Loading" : nil)
    accessibilityHint = message.isHidden ? nil : next.retry
    accessibilityTraits = .image
    if pageable { accessibilityTraits.insert(.adjustable) }
    if stored != nil { accessibilityTraits.insert(.supportsZoom) }
    if !message.isHidden, next.retry != nil { accessibilityTraits.insert(.button) }
    setNeedsLayout()
  }

  private func show(_ image: StoredImage) {
    stopDecoding()
    // The same image again, now with its original, must not undo a zoom.
    let isNew = stored?.size != image.size
    stored = image
    isFull = false
    guard isNew else { return }
    imageView.backgroundColor = image.hasAlpha ? .transparencyGrid : nil
    imageView.image = image.thumbnail
    laidOutSize = .zero
  }

  /// JS decides what stays in memory, so a page that is not about to be seen must not keep its image.
  func unload() {
    stopDecoding()
    showSpinner(false)
    stored = nil
    isFull = false
    imageView.image = nil
    imageView.backgroundColor = nil
  }

  /// Quick loads never flash a spinner.
  private func showSpinner(_ visible: Bool) {
    guard visible else {
      spinnerDelay?.cancel()
      spinnerDelay = nil
      spinner.stopAnimating()
      return
    }
    guard spinnerDelay == nil else { return }
    let work = DispatchWorkItem { [weak self] in self?.spinner.startAnimating() }
    spinnerDelay = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
  }

  // MARK: Decoding

  /// Without the original, the page shows the thumbnail until JS has asked for the image again.
  func sharpen() {
    guard let stored, stored.original != nil, !isFull, decoding == nil else { return }
    let animated = !UIAccessibility.isReduceMotionEnabled
    decodes += 1
    let decode = decodes
    weak var running: DispatchWorkItem?
    let work = DispatchWorkItem { [weak self] in
      let image = autoreleasepool {
        stored.decoded(animated: animated) { running?.isCancelled ?? true }
      }
      DispatchQueue.main.async {
        guard let self, self.decoding != nil, self.decodes == decode else { return }
        self.decoding = nil
        guard let image else { return }
        self.isFull = true
        self.imageView.image = image
      }
    }
    running = work
    decoding = work
    CrowbarImageStore.shared.queue.async(execute: work)
  }

  func soften() {
    stopDecoding()
    isFull = false
    imageView.image = stored?.thumbnail
  }

  private func stopDecoding() {
    decoding?.cancel()
    decoding = nil
  }

  // MARK: Layout and zoom

  var isZoomed: Bool { scroll.zoomScale > scroll.minimumZoomScale + 0.01 }

  func resetZoom(animated: Bool) {
    scroll.setZoomScale(scroll.minimumZoomScale, animated: animated)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    scroll.frame = bounds
    guard bounds.width > 0, bounds.height > 0 else { return }
    spinner.center = CGPoint(x: bounds.midX, y: bounds.midY)
    let width = min(bounds.width - 48, 320)
    let height = message.systemLayoutSizeFitting(
      CGSize(width: width, height: 0), withHorizontalFittingPriority: .required,
      verticalFittingPriority: .fittingSizeLevel
    ).height
    message.frame = CGRect(
      x: (bounds.width - width) / 2, y: (bounds.height - height) / 2, width: width, height: height)
    guard bounds.size != laidOutSize, let size = stored?.size else { return }
    laidOutSize = bounds.size
    // A small image is enlarged only this much, or an icon would fill the screen as a blur.
    let fit = min(bounds.width / size.width, bounds.height / size.height, 2)
    scroll.minimumZoomScale = 1
    scroll.maximumZoomScale = 1
    scroll.zoomScale = 1
    imageView.transform = .identity
    imageView.frame = CGRect(x: 0, y: 0, width: size.width * fit, height: size.height * fit)
    scroll.contentSize = imageView.frame.size
    scroll.maximumZoomScale = max(3, fillScale * 1.5, 1 / fit)
    centerImage()
  }

  private var fillScale: CGFloat {
    max(bounds.width / imageView.bounds.width, bounds.height / imageView.bounds.height)
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { stored == nil ? nil : imageView }

  func scrollViewDidZoom(_ scrollView: UIScrollView) { centerImage() }

  private func centerImage() {
    imageView.center = CGPoint(
      x: max(scroll.contentSize.width, scroll.bounds.width) / 2,
      y: max(scroll.contentSize.height, scroll.bounds.height) / 2)
  }

  /// `point` is in the page. Zooms so the touched part of the image comes to the middle.
  func toggleZoom(at point: CGPoint) {
    guard stored != nil else { return }
    let animated = !UIAccessibility.isReduceMotionEnabled
    if isZoomed { return resetZoom(animated: animated) }
    let target = convert(point, to: imageView)
    let scale = min(scroll.maximumZoomScale, fillScale > 1.2 ? fillScale : 2.5)
    let size = CGSize(width: bounds.width / scale, height: bounds.height / scale)
    scroll.zoom(
      to: CGRect(
        x: target.x - size.width / 2, y: target.y - size.height / 2,
        width: size.width, height: size.height),
      animated: animated)
  }

  // MARK: Accessibility

  override func accessibilityIncrement() { onStep(1) }
  override func accessibilityDecrement() { onStep(-1) }

  override func accessibilityActivate() -> Bool {
    guard !message.isHidden, model.retry != nil else { return false }
    onRetry()
    return true
  }

  override func accessibilityZoomIn(at point: CGPoint) -> Bool { zoomStep(1.5) }
  override func accessibilityZoomOut(at point: CGPoint) -> Bool { zoomStep(1 / 1.5) }

  private func zoomStep(_ factor: CGFloat) -> Bool {
    guard stored != nil else { return false }
    let scale = min(
      max(scroll.zoomScale * factor, scroll.minimumZoomScale), scroll.maximumZoomScale)
    scroll.setZoomScale(scale, animated: false)
    let percent = NumberFormatter.localizedString(from: NSNumber(value: scale), number: .percent)
    UIAccessibility.post(notification: .announcement, argument: percent)
    return true
  }
}
