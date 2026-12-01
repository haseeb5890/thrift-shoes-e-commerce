"use client"

import { useRef, useState } from "react"
import { ArrowDown, ArrowUp, Star, X } from "lucide-react"
import { toast } from "sonner"
import imageCompression from "browser-image-compression"
import { getMediaUploadUrl, deleteStagedMediaUrl } from "@/app/actions/media"

async function compressImage(file: File): Promise<File> {
  try {
    return await imageCompression(file, { maxSizeMB: 1, maxWidthOrHeight: 1600, useWebWorker: true })
  } catch {
    return file // compression is best-effort — fall back to the original rather than block the upload
  }
}

/** Uploads straight from the browser to R2 via a presigned URL — the file never touches our
 * server, so there's no serverless body-size limit to worry about even for video. */
async function uploadToR2(file: File, kind: "image" | "video"): Promise<string> {
  const result = await getMediaUploadUrl({ fileName: file.name, contentType: file.type, size: file.size, kind })
  if ("error" in result) throw new Error(result.error)

  const response = await fetch(result.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } })
  if (!response.ok) throw new Error("Upload failed — please try again.")

  return result.publicUrl
}

type MediaEntry = { id?: string; previewUrl: string; publicUrl: string | null; error: string | null }

function cleanUpStagedMedia(url: string) {
  deleteStagedMediaUrl(url).catch(() => toast.error("Couldn't clean up a removed file from storage — it may still be taking up space."))
}

export function ProductMediaPicker({
  initialImages = [],
  isSubmitting = false,
  submitLabel,
}: {
  initialImages?: { id: string; url: string }[]
  isSubmitting?: boolean
  submitLabel: string
}) {
  const [images, setImages] = useState<MediaEntry[]>(() =>
    initialImages.map(({ id, url }) => ({ id, previewUrl: url, publicUrl: url, error: null })),
  )
  const [video, setVideo] = useState<MediaEntry | null>(null)
  const [removedMediaIds, setRemovedMediaIds] = useState<string[]>([])
  // previewUrls removed while their upload was still in flight — once the upload resolves we
  // clean up the now-orphaned R2 file instead of adding it to the staged list.
  const removedWhileUploading = useRef<Set<string>>(new Set())
  const videoRemovedWhileUploading = useRef(false)

  async function onImagesChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    // Reset the input so choosing the same file again (e.g. after removing it) still fires onChange.
    e.target.value = ""
    if (files.length === 0) return

    const next = files.map((file) => ({ previewUrl: URL.createObjectURL(file), publicUrl: null as string | null, error: null as string | null }))
    // Append to whatever's already staged — picking photos one at a time should build up the
    // list, not replace the ones already selected but not yet confirmed.
    setImages((prev) => [...prev, ...next])

    const results = await Promise.all(
      files.map(async (file, index) => {
        try {
          const compressed = await compressImage(file)
          return { ...next[index], publicUrl: await uploadToR2(compressed, "image") }
        } catch (err) {
          return { ...next[index], error: err instanceof Error ? err.message : "Upload failed" }
        }
      }),
    )
    for (const result of results) {
      if (result.publicUrl && removedWhileUploading.current.has(result.previewUrl)) {
        removedWhileUploading.current.delete(result.previewUrl)
        cleanUpStagedMedia(result.publicUrl)
      }
    }
    setImages((prev) => prev.map((img) => results.find((r) => r.previewUrl === img.previewUrl) ?? img))
  }

  function removeImage(previewUrl: string) {
    const target = images.find((img) => img.previewUrl === previewUrl)
    if (!target) return

    const existingMediaId = target.id
    if (existingMediaId) {
      setRemovedMediaIds((removed) => [...removed, existingMediaId])
    } else {
      URL.revokeObjectURL(target.previewUrl)
      if (target.publicUrl) cleanUpStagedMedia(target.publicUrl)
      else if (!target.error) removedWhileUploading.current.add(previewUrl)
    }
    setImages((current) => current.filter((img) => img.previewUrl !== previewUrl))
  }

  function moveImage(index: number, destination: number) {
    setImages((current) => {
      if (destination < 0 || destination >= current.length) return current
      const next = [...current]
      const [image] = next.splice(index, 1)
      if (!image) return current
      next.splice(destination, 0, image)
      return next
    })
  }

  async function onVideoChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (video) {
      URL.revokeObjectURL(video.previewUrl)
      if (video.publicUrl) cleanUpStagedMedia(video.publicUrl)
      else if (!video.error) videoRemovedWhileUploading.current = true
    }
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) { setVideo(null); return }
    const entry: MediaEntry = { previewUrl: URL.createObjectURL(file), publicUrl: null, error: null }
    setVideo(entry)
    videoRemovedWhileUploading.current = false
    try {
      const publicUrl = await uploadToR2(file, "video")
      if (videoRemovedWhileUploading.current) {
        videoRemovedWhileUploading.current = false
        cleanUpStagedMedia(publicUrl)
        return
      }
      setVideo({ ...entry, publicUrl })
    } catch (err) {
      if (!videoRemovedWhileUploading.current) setVideo({ ...entry, error: err instanceof Error ? err.message : "Upload failed" })
      videoRemovedWhileUploading.current = false
    }
  }

  function removeVideo() {
    setVideo((current) => {
      if (current) {
        URL.revokeObjectURL(current.previewUrl)
        if (current.publicUrl) cleanUpStagedMedia(current.publicUrl)
        else if (!current.error) videoRemovedWhileUploading.current = true
      }
      return null
    })
  }

  const readyImageCount = images.filter((img) => img.publicUrl).length
  const stillUploading = images.some((img) => !img.publicUrl && !img.error) || Boolean(video && !video.publicUrl && !video.error)
  const hasFailedUpload = images.some((img) => img.error) || Boolean(video?.error)
  const canSubmit = !stillUploading && !hasFailedUpload && readyImageCount > 0

  return (
    <div className="flex flex-col gap-5">
      <div>
        <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Product photos (multiple angles)</label>
        <p className="mt-1 text-xs text-muted-foreground">The first photo is the main product image. Use the arrows to reorder or make any photo the main image.</p>
        <input type="file" accept="image/*" multiple onChange={onImagesChange} className="mt-2 block w-full text-sm" />
        {removedMediaIds.map((id) => <input key={id} type="hidden" name="removeMediaIds" value={id} />)}
        {images.length > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {images.map((img, index) => (
              <div key={img.previewUrl} className="relative aspect-square overflow-hidden border border-border bg-secondary">
                <img src={img.previewUrl} alt={`Preview ${index + 1}`} className="size-full object-cover" />
                {!img.publicUrl && !img.error && <div className="absolute inset-0 flex items-center justify-center bg-background/70 text-[10px] font-bold uppercase">Uploading...</div>}
                {img.error && <div className="absolute inset-0 flex items-center justify-center bg-destructive/80 p-1 text-center text-[9px] font-bold text-destructive-foreground">{img.error}</div>}
                {img.publicUrl && <input type="hidden" name="imageUrls" value={img.publicUrl} />}
                <span className="absolute inset-x-0 top-0 bg-background/90 py-1 text-center text-[10px] font-bold uppercase">
                  {index === 0 ? "Main image" : `Photo ${index + 1}`}
                </span>
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-background/90 p-1">
                  {index > 0 && (
                    <button type="button" onClick={() => moveImage(index, index - 1)} aria-label={`Move photo ${index + 1} earlier`} className="flex size-7 items-center justify-center border border-border bg-background">
                      <ArrowUp size={14} />
                    </button>
                  )}
                  {index > 0 && (
                    <button type="button" onClick={() => moveImage(index, 0)} aria-label={`Make photo ${index + 1} the main image`} className="flex h-7 items-center gap-1 border border-border bg-background px-2 text-[10px] font-bold uppercase">
                      <Star size={12} /> Main
                    </button>
                  )}
                  {index < images.length - 1 && (
                    <button type="button" onClick={() => moveImage(index, index + 1)} aria-label={`Move photo ${index + 1} later`} className="flex size-7 items-center justify-center border border-border bg-background">
                      <ArrowDown size={14} />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => removeImage(img.previewUrl)}
                  aria-label={`Remove preview ${index + 1}`}
                  className="absolute right-1 top-8 flex size-6 items-center justify-center rounded-full bg-foreground/80 text-background"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        {readyImageCount === 0 && <p className="mt-1 text-xs text-muted-foreground">At least one photo is required.</p>}
      </div>
      <div>
        <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Product video (optional)</label>
        <input type="file" accept="video/*" onChange={onVideoChange} className="mt-2 block w-full text-sm" />
        {video && (
          <div className="relative mt-3 max-w-xs">
            <video src={video.previewUrl} controls className="w-full bg-secondary" />
            {!video.publicUrl && !video.error && <p className="mt-1 text-xs font-bold uppercase text-muted-foreground">Uploading...</p>}
            {video.error && <p className="mt-1 text-xs font-bold text-destructive">{video.error}</p>}
            {video.publicUrl && <input type="hidden" name="videoUrl" value={video.publicUrl} />}
            <button
              type="button"
              onClick={removeVideo}
              aria-label="Remove video"
              className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-foreground/80 text-background"
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
      {hasFailedUpload && <p className="text-sm font-bold text-destructive">Some files failed to upload — reselect them before submitting.</p>}
      <SubmitButton canSubmit={canSubmit} isSubmitting={isSubmitting} stillUploading={stillUploading} submitLabel={submitLabel} />
    </div>
  )
}

// The parent form (AdminProductForm) submits via onSubmit and navigates away immediately rather
// than waiting on createProduct/updateProduct — so there's no meaningful "saving" pending state
// to show here beyond the client-side upload progress this button already gates on.
function SubmitButton({ canSubmit, isSubmitting, stillUploading, submitLabel }: { canSubmit: boolean; isSubmitting: boolean; stillUploading: boolean; submitLabel: string }) {
  return (
    <div className="sticky bottom-0 z-20 -mx-6 border-t border-border bg-background/95 px-6 py-3 backdrop-blur-sm">
      <button type="submit" disabled={!canSubmit || isSubmitting} className="h-12 w-full bg-primary font-bold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
        {isSubmitting ? (submitLabel === "Save changes" ? "Saving changes..." : "Creating product...") : stillUploading ? "Uploading..." : submitLabel}
      </button>
    </div>
  )
}
