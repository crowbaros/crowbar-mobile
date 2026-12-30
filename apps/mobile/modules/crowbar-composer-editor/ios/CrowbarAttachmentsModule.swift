import ExpoModulesCore
import UIKit

public final class CrowbarAttachmentsModule: Module {
  private static let queue = DispatchQueue(
    label: "org.crowbaros.crowbar.attachments", qos: .userInitiated)
  @MainActor private lazy var picker = AttachmentPicker()

  public func definition() -> ModuleDefinition {
    Name("CrowbarAttachments")

    Constant("hasCamera") { UIImagePickerController.isSourceTypeAvailable(.camera) }

    OnCreate { AttachmentInbox.removeLeftovers() }

    AsyncFunction("choose") { (source: String, limit: Int, promise: Promise) in
      MainActor.assumeIsolated {
        guard let presenter = self.appContext?.utilities?.currentViewController() else {
          return promise.reject("unavailable", "There is nothing to present from.")
        }
        self.picker.choose(source, limit: limit, from: presenter) { result in
          switch result {
          case .success(let batch): promise.resolve(batch)
          case .failure(.cameraDenied): promise.reject("camera_denied", "Camera access is off.")
          case .failure(.unavailable): promise.reject("unavailable", "It could not be presented.")
          }
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("take") {
      (batch: String, machine: String, room: AttachmentRoom, promise: Promise) in
      Task.detached(priority: .userInitiated) {
        promise.resolve(await AttachmentInbox.shared.take(batch, machine: machine, room: room))
      }
    }

    Function("drop") { (batch: String) in AttachmentInbox.shared.drop(batch) }

    AsyncFunction("read") {
      (machine: String, id: String, offset: Int, length: Int) throws -> String in
      try AttachmentStore.read(machine, id, offset: offset, length: length).base64EncodedString()
    }.runOnQueue(Self.queue)

    Function("url") { (machine: String, id: String) -> String? in
      AttachmentStore.url(machine, id)?.absoluteString
    }

    Function("remove") { (machine: String, ids: [String]) in AttachmentStore.remove(machine, ids) }

    Function("keepOnly") { (machine: String, ids: [String]) -> [String] in
      AttachmentStore.keepOnly(machine, ids)
    }

    Function("keepMachines") { (ids: [String]) in AttachmentStore.keepMachines(ids) }
  }
}
