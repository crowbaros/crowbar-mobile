import UIKit
import UniformTypeIdentifiers

final class CrowbarComposerTextView: UITextView {
  var onSubmit: (() -> Void)?
  var returnSubmits = false
  var onMenuKey: ((String) -> Void)?
  /// The keys that a menu above the text wants now, by their names in `menuInputs`.
  var menuKeys: Set<String> = []

  private static let menuInputs = [
    "up": UIKeyCommand.inputUpArrow, "down": UIKeyCommand.inputDownArrow, "tab": "\t",
    "return": "\r", "escape": UIKeyCommand.inputEscape,
  ]
  /// Takes the images that are pasted or dropped here. Without it only text is accepted.
  var onImages: (([ArrivingImage]) -> Void)? { didSet { acceptPastes() } }
  private var arriving: [ArrivingImage] = []

  init() {
    super.init(frame: .zero, textContainer: nil)
    acceptPastes()
    pasteDelegate = self
    addGestureRecognizer(BackGestureBlocker(textView: self))
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  /// Paste and drop both ask this first.
  private func acceptPastes() {
    let configuration = UIPasteConfiguration(forAccepting: NSString.self)
    if onImages != nil {
      configuration.addAcceptableTypeIdentifiers([UTType.image.identifier])
    }
    pasteConfiguration = configuration
  }

  /// Asking what kinds there are needs no permission. Text wins, as in a passage copied from a page.
  private var pastesImages: Bool {
    let board = UIPasteboard.general
    return onImages != nil && isEditable && board.hasImages && !board.hasStrings
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(paste(_:)), pastesImages { return true }
    return super.canPerformAction(action, withSender: sender)
  }

  override func paste(_ sender: Any?) {
    guard pastesImages else { return super.paste(sender) }
    let images = UIPasteboard.general.itemProviders.filter(Self.isImage)
    if !images.isEmpty { onImages?(images.map(ArrivingImage.init)) }
  }

  private static func isImage(_ provider: NSItemProvider) -> Bool {
    provider.hasItemConformingToTypeIdentifier(UTType.image.identifier)
      || provider.canLoadObject(ofClass: UIImage.self)
  }

  /// UIKit asks for these only for a hardware keyboard, so the software Return is always a new line.
  override var keyCommands: [UIKeyCommand]? {
    let inherited = super.keyCommands ?? []
    // While an input method is composing, Return belongs to it.
    guard isEditable, markedTextRange == nil else { return inherited }
    var commands = Self.menuInputs.compactMap { name, input in
      menuKeys.contains(name) ? menuCommand(name, input) : nil
    }
    commands.append(command("Send", [.command], #selector(submit)))
    if returnSubmits {
      if !menuKeys.contains("return") { commands.append(command("Send", [], #selector(submit))) }
      commands.append(command("New Line", [.shift], #selector(insertLine)))
    }
    return inherited + commands
  }

  private func command(
    _ title: String, _ modifiers: UIKeyModifierFlags, _ action: Selector
  ) -> UIKeyCommand {
    let command = UIKeyCommand(input: "\r", modifierFlags: modifiers, action: action)
    command.discoverabilityTitle = title
    command.wantsPriorityOverSystemBehavior = true
    return command
  }

  private func menuCommand(_ name: String, _ input: String) -> UIKeyCommand {
    let command = UIKeyCommand(input: input, modifierFlags: [], action: #selector(menuKey))
    command.wantsPriorityOverSystemBehavior = true
    if name == "tab" { command.discoverabilityTitle = "Insert Command" }
    if name == "escape" { command.discoverabilityTitle = "Close Commands" }
    return command
  }

  @objc private func menuKey(_ command: UIKeyCommand) {
    guard let name = Self.menuInputs.first(where: { $0.value == command.input })?.key else { return }
    onMenuKey?(name)
  }

  @objc private func submit() { onSubmit?() }

  @objc private func insertLine() { insertText("\n") }
}

extension CrowbarComposerTextView: UITextPasteDelegate {
  /// Everything that is dropped comes through here, one item at a time. The app gets them as one.
  func textPasteConfigurationSupporting(
    _ support: any UITextPasteConfigurationSupporting, transform item: any UITextPasteItem
  ) {
    let provider = item.itemProvider
    guard onImages != nil, !provider.canLoadObject(ofClass: NSString.self), Self.isImage(provider)
    else { return item.setDefaultResult() }
    if arriving.isEmpty {
      RunLoop.main.perform(inModes: [.common]) { [weak self] in self?.deliver() }
    }
    arriving.append(ArrivingImage(provider))
    item.setNoResult()
  }

  private func deliver() {
    let images = arriving
    arriving = []
    if !images.isEmpty { onImages?(images) }
  }
}

/// While the text has focus, a drag that starts in it selects text or moves the caret. Every pan of
/// a view around it, such as both of the navigation controller's back swipes, waits for this one to
/// fail, and it doesn't. A scroll view around it still scrolls.
private final class BackGestureBlocker: UIPanGestureRecognizer, UIGestureRecognizerDelegate {
  private weak var textView: UITextView?

  init(textView: UITextView) {
    self.textView = textView
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesEnded = false
    delegate = self
  }

  override func shouldBeRequiredToFail(by other: UIGestureRecognizer) -> Bool {
    guard other is UIPanGestureRecognizer, let textView, textView.isFirstResponder,
      let around = other.view, !(around is UIScrollView)
    else { return false }
    return around !== textView && textView.isDescendant(of: around)
  }

  func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    textView?.isFirstResponder == true
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool { true }
}
