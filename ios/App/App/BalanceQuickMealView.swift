import AVFoundation
import SwiftUI
import UIKit

struct BalanceQuickMealView: View {
    let save: @MainActor (String, String, String) async -> String
    let close: () -> Void

    @State private var photoData: Data?
    @State private var description = ""
    @State private var entryID = UUID().uuidString.lowercased()
    @State private var showingCamera = false
    @State private var opened = false
    @State private var saving = false
    @State private var saved = false
    @State private var message: String?
    @FocusState private var editingDescription: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Meal Camera").font(.headline)
                Spacer()
                Button(saved ? "Done" : "Cancel", action: close)
                    .disabled(saving)
            }
            .padding()
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let photoData, let image = UIImage(data: photoData) {
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: .infinity, maxHeight: 240)
                            .accessibilityLabel("Meal photo")
                    }
                    if !saved {
                        Button(photoData == nil ? "Take Photo" : "Retake Photo") {
                            Task { await openCamera() }
                        }
                        .buttonStyle(.bordered)
                        .disabled(saving)

                        Text("What did you eat?").font(.headline)
                        TextEditor(text: $description)
                            .focused($editingDescription)
                            .frame(minHeight: 88)
                            .accessibilityLabel("What did you eat?")
                            .padding(4)
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary))
                            .disabled(saving)
                    }
                    if let message {
                        Text(message)
                            .foregroundStyle(.primary)
                            .accessibilityAddTraits(.updatesFrequently)
                    }
                }
                .padding()
                .frame(maxWidth: 460)
                .frame(maxWidth: .infinity)
            }
            if !saved {
                Divider()
                Button {
                    Task { await logMeal() }
                } label: {
                    Text(saving ? "Logging meal…" : "Log Meal")
                        .frame(maxWidth: .infinity, minHeight: 36)
                }
                .buttonStyle(.borderedProminent)
                .disabled(saving || photoData == nil)
                .frame(maxWidth: 428)
                .padding(.horizontal)
                .padding(.vertical, 8)
            }
        }
        .background(Color(uiColor: .systemBackground))
        .task {
            guard !opened else { return }
            opened = true
            await openCamera()
        }
        .fullScreenCover(isPresented: $showingCamera) {
            BalanceMealPhotoPicker { data in
                showingCamera = false
                if let data {
                    photoData = data
                    message = nil
                }
            }
            .ignoresSafeArea()
        }
    }

    @MainActor private func openCamera() async {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            message = "The camera is unavailable."
            return
        }
        let status = AVCaptureDevice.authorizationStatus(for: .video)
        let allowed: Bool
        if status == .notDetermined {
            allowed = await AVCaptureDevice.requestAccess(for: .video)
        } else {
            allowed = status == .authorized
        }
        guard allowed else {
            message = "Allow camera access for Balance in Settings, then try again."
            return
        }
        showingCamera = true
    }

    @MainActor private func logMeal() async {
        guard let photoData, !saving, !saved else { return }
        editingDescription = false
        saving = true
        message = nil
        defer { saving = false }
        switch await save(entryID, photoData.base64EncodedString(), description.trimmingCharacters(in: .whitespacesAndNewlines)) {
        case "saved":
            saved = true
            message = "Meal logged."
        case "sign-in":
            message = "Open Balance and sign in before using Meal Camera."
        default:
            message = "Your meal could not be logged. Your photo is still here. Try again."
        }
    }
}

private struct BalanceMealPhotoPicker: UIViewControllerRepresentable {
    let finish: (Data?) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(finish: finish)
    }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        if UIImagePickerController.isCameraDeviceAvailable(.rear) {
            camera.cameraDevice = .rear
        }
        camera.delegate = context.coordinator
        return camera
    }

    func updateUIViewController(_ camera: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        private let finish: (Data?) -> Void

        init(finish: @escaping (Data?) -> Void) {
            self.finish = finish
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            finish(nil)
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            guard let image = info[.originalImage] as? UIImage else {
                finish(nil)
                return
            }
            let scale = min(1, 1280 / max(image.size.width, image.size.height))
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
                image.draw(in: CGRect(origin: .zero, size: size))
            }
            finish(resized.jpegData(compressionQuality: 0.72))
        }
    }
}
