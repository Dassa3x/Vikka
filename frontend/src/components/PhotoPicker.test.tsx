import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { PhotoPicker } from "./PhotoPicker";
import { MAX_PHOTO_BYTES } from "../services/listings";

function Harness() {
  const [files, setFiles] = useState<File[]>([]);
  return (
    <>
      <PhotoPicker files={files} onChange={setFiles} />
      <output data-testid="count">{files.length}</output>
    </>
  );
}

const png = (name: string, size = 1024) => new File([new Uint8Array(size)], name, { type: "image/png" });

describe("PhotoPicker", () => {
  it("shows a preview for each chosen photo and counts them", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.upload(screen.getByTestId("photo-input"), [png("one.png"), png("two.png")]);

    expect(screen.getByTestId("count")).toHaveTextContent("2");
    expect(screen.getByAltText("Selected photo 1: one.png")).toBeInTheDocument();
    expect(screen.getByText("Cover")).toBeInTheDocument();
    expect(screen.getByText(/2 of 3 selected/)).toBeInTheDocument();
  });

  it("removes a photo", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.upload(screen.getByTestId("photo-input"), [png("one.png"), png("two.png")]);
    await user.click(screen.getByRole("button", { name: "Remove one.png" }));

    expect(screen.getByTestId("count")).toHaveTextContent("1");
    expect(screen.queryByAltText("Selected photo 1: one.png")).not.toBeInTheDocument();
  });

  it("refuses a fourth photo and keeps the three already chosen", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.upload(screen.getByTestId("photo-input"), [png("1.png"), png("2.png"), png("3.png")]);
    await user.upload(screen.getByTestId("photo-input"), png("4.png"));

    expect(screen.getByRole("alert")).toHaveTextContent(/at most 3 photos/i);
    expect(screen.getByTestId("count")).toHaveTextContent("3");
  });

  it("refuses a file over 8 MB", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.upload(screen.getByTestId("photo-input"), png("huge.png", MAX_PHOTO_BYTES + 1));

    expect(screen.getByRole("alert")).toHaveTextContent(/8 MB/);
    expect(screen.getByTestId("count")).toHaveTextContent("0");
  });

  it("refuses a format that is not JPG or PNG", () => {
    render(<Harness />);

    // The file dialog filters by accept; a forced choice must still be refused.
    fireEvent.change(screen.getByTestId("photo-input"), {
      target: { files: [new File([new Uint8Array(10)], "notes.txt", { type: "text/plain" })] },
    });

    expect(screen.getByRole("alert")).toHaveTextContent(/JPG and PNG/);
    expect(screen.getByTestId("count")).toHaveTextContent("0");
  });

  it("says when the maximum is reached", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.upload(screen.getByTestId("photo-input"), [png("1.png"), png("2.png"), png("3.png")]);

    expect(screen.getByText(/Maximum of 3 photos reached/)).toBeInTheDocument();
  });
});
