import AVFoundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Presents one system picker at a time. It settles as soon as the person has chosen, because reading
/// a photo can include a download from iCloud.
@MainActor
final class AttachmentPicker: NSObject {
  enum Problem: Error { case cameraDenied, unavailable }

  private var settle: ((Result<String?, Problem>) -> Void)?
  /// What is on screen. The app can also dismiss it itself, and UIKit tells nobody about that.
  private weak var picker: UIViewController?
  private var shown = false
  private var asking = false

  func choose(
    _ source: String, limit: Int, from presenter: UIViewController,
    then settle: @escaping (Result<String?, Problem>) -> Void
  ) {
    if self.settle != nil {
      let dismissed = picker == nil || shown && picker?.viewIfLoaded?.window == nil
      guard !asking, dismissed else { return settle(.success(nil)) }
      finish(nil)
    }
    self.settle = settle
    switch source {
    case "camera":
      // UIKit throws where there is none.
      guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
        return end(.failure(.unavailable))
      }
      asking = true
      Task {
        // Without access UIKit shows a black camera and doesn't say why.
        let allowed = await AVCaptureDevice.requestAccess(for: .video)
        asking = false
        guard allowed else { return end(.failure(.cameraDenied)) }
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.mediaTypes = [UTType.image.identifier]
        picker.delegate = self
        present(picker, from: presenter)
      }
    case "photos":
      // Without a photo library it needs no permission, because the picker runs in its own process.
      var configuration = PHPickerConfiguration()
      configuration.filter = .images
      configuration.selectionLimit = max(1, limit)
      configuration.selection = .ordered
      configuration.preferredAssetRepresentationMode = .current
      let picker = PHPickerViewController(configuration: configuration)
      picker.delegate = self
      present(picker, from: presenter)
    default:
      let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
      picker.allowsMultipleSelection = limit > 1
      picker.delegate = self
      present(picker, from: presenter)
    }
  }

  private func present(_ picker: UIViewController, from presenter: UIViewController) {
    self.picker = picker
    shown = false
    // UIKit can wait for the menu that this was chosen from to go. When it can't present at all it
    // only logs that and never calls back.
    presenter.present(picker, animated: true) { [weak self, weak picker] in
      guard let self, let picker else { return }
      if picker === self.picker { shown = true } else { picker.dismiss(animated: true) }
    }
    // A picker that is swiped away must not leave the app waiting.
    picker.presentationController?.delegate = self
    Task { [weak picker] in
      try? await Task.sleep(for: .seconds(3))
      guard let picker, picker === self.picker, !shown else { return }
      end(.failure(.unavailable))
    }
  }

  private func finish(_ batch: String?) { end(.success(batch)) }

  private func end(_ result: Result<String?, Problem>) {
    let settle = settle
    self.settle = nil
    picker = nil
    settle?(result)
  }
}

extension AttachmentPicker: PHPickerViewControllerDelegate {
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    finish(results.isEmpty ? nil : AttachmentInbox.shared.put(photos: results.map(\.itemProvider)))
  }
}

extension AttachmentPicker: UIImagePickerControllerDelegate, UINavigationControllerDelegate {
  func imagePickerController(
    _ picker: UIImagePickerController,
    didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
  ) {
    picker.dismiss(animated: true)
    finish((info[.originalImage] as? UIImage).map { AttachmentInbox.shared.put(camera: $0) })
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
    finish(nil)
  }
}

extension AttachmentPicker: UIDocumentPickerDelegate {
  func documentPicker(
    _ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]
  ) {
    finish(urls.isEmpty ? nil : AttachmentInbox.shared.put(files: urls))
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(nil) }
}

extension AttachmentPicker: UIAdaptivePresentationControllerDelegate {
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(nil)
  }
}
