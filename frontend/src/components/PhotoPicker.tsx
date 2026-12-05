/**
 * Photo picker for the listing wizard (Dulakmi, Day 1).
 *
 * The rules are the frozen Day 1 rules: at most 3 photos, JPG or PNG, 8 MB
 * each. A selection that breaks a rule is refused as a whole and the reason
 * is shown; nothing is silently dropped.
 */

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  ALLOWED_PHOTO_TYPES,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  checkPhotoSelection,
} from "../services/listings";

const MEGABYTE = 1024 * 1024;

export function PhotoPicker({
  files,
  onChange,
  disabled = false,
  existingCount = 0,
  maxPhotos = MAX_PHOTOS,
  maxPhotoBytes = MAX_PHOTO_BYTES,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
  /** Photos already saved on the listing; they count towards the maximum. */
  existingCount?: number;
  maxPhotos?: number;
  maxPhotoBytes?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);

  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);

  useEffect(() => {
    return () => {
      for (const url of previews) URL.revokeObjectURL(url);
    };
  }, [previews]);

  const addFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;

    const problem = checkPhotoSelection(incoming, files.length + existingCount, maxPhotos, maxPhotoBytes);
    if (problem) {
      setError(problem);
      return;
    }

    setError("");
    onChange([...files, ...incoming]);
  };

  const handleInput = (event: ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(event.target.files ?? []));
    // Allows choosing the same file again after removing it.
    event.target.value = "";
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    addFiles(Array.from(event.dataTransfer.files));
  };

  const removeAt = (index: number) => {
    setError("");
    onChange(files.filter((_, position) => position !== index));
  };

  const full = files.length + existingCount >= maxPhotos;

  return (
    <div>
      <div
        className={`upload-zone large ${dragging ? "is-dragging" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <strong>
          {full
            ? `Maximum of ${maxPhotos} photos reached`
            : `Add up to ${maxPhotos} photos of the actual item`}
        </strong>
        <span>
          JPG or PNG, up to {maxPhotoBytes / MEGABYTE} MB each · {files.length + existingCount} of {maxPhotos} selected
        </span>

        <input
          ref={inputRef}
          type="file"
          accept={ALLOWED_PHOTO_TYPES.join(",")}
          multiple
          onChange={handleInput}
          disabled={disabled}
          className="sr-only"
          id="listing-photos"
          data-testid="photo-input"
        />
        {/* Kept enabled at three photos so a fourth choice gets an explicit reason. */}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => inputRef.current?.click()}
          disabled={disabled}
        >
          Choose images
        </button>
      </div>

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      {files.length > 0 && (
        <div className="image-previews">
          {files.map((file, index) => (
            <div className="cover" key={`${file.name}-${file.size}-${index}`}>
              <img src={previews[index]} alt={`Selected photo ${index + 1}: ${file.name}`} />
              {index === 0 && <span className="badge badge-verified">Cover</span>}
              <button type="button" onClick={() => removeAt(index)} disabled={disabled} aria-label={`Remove ${file.name}`}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
