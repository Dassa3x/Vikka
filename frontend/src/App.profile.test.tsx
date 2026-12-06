import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const profileApi = vi.hoisted(() => ({
  getUser: vi.fn(),
  updateUser: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  storageFrom: vi.fn(),
  createSignedUrl: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("./lib/supabase", () => ({
  supabase: {
    auth: { getUser: profileApi.getUser, updateUser: profileApi.updateUser },
    from: profileApi.from,
    rpc: profileApi.rpc,
    storage: { from: profileApi.storageFrom },
  },
}));
vi.mock("./components/LiveListings", () => ({ LiveBrowse: () => <div>Live catalogue</div>, LiveListingForm: () => null, LiveOwnListings: () => null, LiveDetail: () => null, LiveAdminListings: () => null }));
vi.mock("./components/CommunityFeatures", () => ({ LiveNotificationsBell: () => null, LiveNotifications: () => null, LiveReviews: () => null, LiveListingReports: () => null, LiveDisputes: () => null, UnreadBadge: () => null }));

import { Dashboard } from "./App";

function configureProfile(profile: Record<string, unknown>) {
  profileApi.getUser.mockResolvedValue({ data: { user: { id: "42f05f77-1fc1-42d8-9d7f-d25e60f6af4d" } }, error: null });
  profileApi.updateUser.mockResolvedValue({ error: null });
  profileApi.rpc.mockResolvedValue({ error: null });
  profileApi.createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://signed.example/avatar.jpg" }, error: null });
  profileApi.upload.mockResolvedValue({ error: null });
  profileApi.remove.mockResolvedValue({ error: null });
  const single = vi.fn().mockResolvedValue({ data: profile, error: null });
  const eq = vi.fn().mockReturnValue({ single });
  const select = vi.fn().mockReturnValue({ eq });
  profileApi.from.mockReturnValue({ select });
  profileApi.storageFrom.mockReturnValue({
    createSignedUrl: profileApi.createSignedUrl,
    upload: profileApi.upload,
    remove: profileApi.remove,
  });
}

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  profileApi.getUser.mockReset();
  profileApi.updateUser.mockReset();
  profileApi.from.mockReset();
  profileApi.rpc.mockReset();
  profileApi.storageFrom.mockReset();
  profileApi.createSignedUrl.mockReset();
  profileApi.upload.mockReset();
  profileApi.remove.mockReset();
  configureProfile({
    full_name: "Existing Member",
    contact_phone: null,
    birth_year: null,
    faculty_name: null,
    cinec_id_number: null,
    living_address: null,
    avatar_path: null,
  });
});

it("lets an existing member fill required phone and CINEC ID before saving", async () => {
  const onNameSaved = vi.fn();
  render(
    <Dashboard
      section="Account Settings"
      navigate={vi.fn()}
      onSection={vi.fn()}
      onPost={vi.fn()}
      accountEmail="member@example.com"
      accountName="Existing Member"
      onAccountNameChange={onNameSaved}
      onLogout={vi.fn()}
    />,
  );

  expect(await screen.findByDisplayValue("Existing Member")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: /Phone number/ })).toBeRequired();
  expect(screen.getByRole("textbox", { name: /CINEC ID number/ })).toBeRequired();
  expect(screen.getByRole("spinbutton", { name: /Birth year/ })).not.toBeRequired();
  expect(screen.getByRole("textbox", { name: /Living address/ })).not.toBeRequired();

  const form = screen.getByRole("button", { name: "Save profile" }).closest("form");
  expect(form).not.toBeNull();
  fireEvent.submit(form!);
  expect(await screen.findByText("Enter your phone number.")).toBeInTheDocument();
  expect(screen.getByText("Enter your CINEC ID number.")).toBeInTheDocument();
  expect(profileApi.rpc).not.toHaveBeenCalled();

  fireEvent.change(screen.getByRole("textbox", { name: /Phone number/ }), { target: { value: "0712 345 678" } });
  fireEvent.change(screen.getByRole("textbox", { name: /CINEC ID number/ }), { target: { value: "CINEC-2026-001" } });
  fireEvent.submit(form!);

  await waitFor(() => expect(profileApi.rpc).toHaveBeenCalledWith("update_my_profile_details", {
    p_full_name: "Existing Member",
    p_contact_phone: "0712 345 678",
    p_birth_year: null,
    p_faculty_name: null,
    p_cinec_id_number: "CINEC-2026-001",
    p_living_address: null,
    p_avatar_path: null,
  }));
  expect(await screen.findByText("Profile saved.")).toHaveAttribute("role", "status");
  expect(onNameSaved).toHaveBeenCalledWith("Existing Member");
});

it("loads and displays a signed private profile photo", async () => {
  configureProfile({
    full_name: "Ayesha Silva",
    contact_phone: "+94712345678",
    birth_year: 2001,
    faculty_name: "Faculty of Computing",
    cinec_id_number: "CINEC-2026-009",
    living_address: "No. 10, Galle Road, Matara",
    avatar_path: "42f05f77-1fc1-42d8-9d7f-d25e60f6af4d/avatar-example.png",
  });
  const { container } = render(
    <Dashboard
      section="Account Settings"
      navigate={vi.fn()}
      onSection={vi.fn()}
      onPost={vi.fn()}
      accountEmail="member@example.com"
      accountName="Ayesha Silva"
      onLogout={vi.fn()}
    />,
  );

  expect(await screen.findByDisplayValue("CINEC-2026-009")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: /Living address/ })).toHaveValue("No. 10, Galle Road, Matara");
  expect(profileApi.createSignedUrl).toHaveBeenCalled();
  expect(screen.getByRole("img", { name: "Profile" })).toHaveAttribute("src", "https://signed.example/avatar.jpg");
  await waitFor(() => {
    expect(container.querySelector(".portal-profile .avatar img")).toHaveAttribute("src", "https://signed.example/avatar.jpg");
  });
});

it("updates the left sidebar avatar after saving an uploaded profile photo", async () => {
  configureProfile({
    full_name: "Dasun thenura",
    contact_phone: "+94740463580",
    birth_year: null,
    faculty_name: null,
    cinec_id_number: "IFLS10",
    living_address: null,
    avatar_path: null,
  });
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:profile-photo-preview"),
    revokeObjectURL: vi.fn(),
  });

  const { container } = render(
    <Dashboard
      section="Account Settings"
      navigate={vi.fn()}
      onSection={vi.fn()}
      onPost={vi.fn()}
      accountEmail="member@example.com"
      accountName="Dasun thenura"
      onLogout={vi.fn()}
    />,
  );

  expect(await screen.findByDisplayValue("IFLS10")).toBeInTheDocument();
  const photo = new File(
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    "avatar.png",
    { type: "image/png" },
  );
  fireEvent.change(screen.getByLabelText(/Choose photo/), { target: { files: [photo] } });
  const form = screen.getByRole("button", { name: "Save profile" }).closest("form");
  expect(form).not.toBeNull();
  fireEvent.submit(form!);

  expect(await screen.findByText("Profile saved.")).toHaveAttribute("role", "status");
  expect(profileApi.upload).toHaveBeenCalledTimes(1);
  await waitFor(() => {
    expect(container.querySelector(".portal-profile .avatar img")).toHaveAttribute("src", "https://signed.example/avatar.jpg");
  });
});
