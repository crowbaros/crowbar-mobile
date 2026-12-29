import ExpoModulesCore
import UIKit

/// Keeps the hosted UISplitViewController expanded at every width, so the app's width class, not
/// UIKit's size class, decides the layout and columns never move between navigation controllers.
final class CrowbarSplitContainerView: ExpoView {
  var compactContent = false {
    didSet { if compactContent != oldValue { configureColumns() } }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    if #available(iOS 17.0, *) {
      traitOverrides.horizontalSizeClass = .regular
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil { configureColumns() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    configureColumns()
  }

  private var splitController: UISplitViewController? {
    subviews.lazy.compactMap { host in
      host.subviews.lazy.compactMap { $0.next as? UISplitViewController }.first
        ?? host.next as? UISplitViewController
    }.first
  }

  private func configureColumns() {
    guard let split = splitController else { return }
    var columns: [UISplitViewController.Column] = [.primary, .secondary]
    if #available(iOS 26.0, *) { columns.append(.inspector) }
    for column in columns {
      guard let navigation = split.viewController(for: column) as? UINavigationController else {
        continue
      }
      hideColumnBar(of: navigation)
      navigation.interactivePopGestureRecognizer?.isEnabled = false
      if #available(iOS 26.0, *) {
        navigation.interactiveContentPopGestureRecognizer?.isEnabled = false
      }
      if #available(iOS 17.0, *) {
        if compactContent {
          navigation.traitOverrides.horizontalSizeClass = .compact
        } else if navigation.traitOverrides.contains(UITraitHorizontalSizeClass.self) {
          navigation.traitOverrides.remove(UITraitHorizontalSizeClass.self)
        }
      }
    }
  }

  /// Each column hosts its own stack and bar. react-native-screens shows an empty bar for a plain
  /// column whenever it appears and has no prop to turn that off.
  private func hideColumnBar(of navigation: UINavigationController) {
    let coordinatorKey = "headerCoordinator"
    let flagSetter = NSSelectorFromString("setShowsNavigationBarWithoutHeaderConfig:")
    if let root = navigation.viewControllers.first,
      root.responds(to: NSSelectorFromString(coordinatorKey)),
      let coordinator = root.value(forKey: coordinatorKey) as? NSObject,
      coordinator.responds(to: flagSetter)
    {
      coordinator.setValue(false, forKey: "showsNavigationBarWithoutHeaderConfig")
    }
    if !navigation.isNavigationBarHidden {
      navigation.setNavigationBarHidden(true, animated: false)
    }
  }
}
