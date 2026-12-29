import ExpoModulesCore
import UIKit

struct ImageViewerPage: Record {
  @Field var source = ""
  @Field var label = ""
  @Field var image: String?
  @Field var message: String?
  @Field var retry: String?
}

/// Has no pixels of its own. While `open`, it keeps the full-screen viewer presented over whatever
/// is on screen, and reports when UIKit has finished taking it away.
final class CrowbarImageViewerView: ExpoView {
  let onPageChange = EventDispatcher()
  let onRetry = EventDispatcher()
  let onDismiss = EventDispatcher()

  var pages: [ImageViewerPage] = []
  var startIndex = 0
  var open = false

  private var viewer: CrowbarImageViewerController?
  private var finished = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window == nil else { return sync() }
    finished = true
    viewer?.onClosed = {}
    viewer?.closeAtOnce()
    viewer = nil
  }

  func sync() {
    if let viewer {
      viewer.update(pages)
      if !open { viewer.close() }
    } else if open, !finished, window != nil {
      present()
    } else if !open, !finished {
      finish()
    }
  }

  private func finish() {
    viewer = nil
    guard !finished else { return }
    finished = true
    onDismiss()
  }

  private func present() {
    guard !pages.isEmpty, var presenter = window?.rootViewController else { return finish() }
    while let next = presenter.presentedViewController, !next.isBeingDismissed { presenter = next }
    // UIKit drops a presentation that starts during another one.
    if let transition = presenter.presentedViewController?.transitionCoordinator
      ?? presenter.transitionCoordinator
    {
      transition.animate(alongsideTransition: nil) { [weak self] _ in
        DispatchQueue.main.async { self?.sync() }
      }
      return
    }
    let viewer = CrowbarImageViewerController(pages: pages, index: startIndex)
    viewer.onPageChange = { [weak self] index in self?.onPageChange(["index": index]) }
    viewer.onRetry = { [weak self] index in self?.onRetry(["index": index]) }
    viewer.onClosed = { [weak self] in self?.finish() }
    self.viewer = viewer
    let navigation = CrowbarImageViewerNavigation(viewer: viewer)
    presenter.present(navigation, animated: false) { viewer.animateIn() }
    if navigation.presentingViewController == nil { finish() }
  }
}
