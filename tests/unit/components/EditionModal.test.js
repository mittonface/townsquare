import { describe, it, expect, vi } from "vitest";
import { shallowMount } from "@vue/test-utils";
import EditionModal from "@/components/modals/EditionModal.vue";
import { dialog } from "@/utils/dialog";
import { createTestStore } from "../../helpers/store";

const URL = "https://example.com/custom-script.json";

const mountModal = () => {
  const store = createTestStore();
  const wrapper = shallowMount(EditionModal, {
    global: { plugins: [store], stubs: { "font-awesome-icon": true } },
  });
  const parseRoles = vi.spyOn(wrapper.vm, "parseRoles");
  const alert = vi.spyOn(dialog, "alert").mockResolvedValue();
  return { store, wrapper, parseRoles, alert };
};

const response = (status, body) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("EditionModal: load custom script from URL (#15)", () => {
  it("loads the script from a successful response", async () => {
    const script = [{ id: "_meta", name: "My Script" }, "washerwoman"];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(200, script)),
    );
    const { wrapper, parseRoles, alert } = mountModal();
    await wrapper.vm.handleURL(URL);
    expect(fetch).toHaveBeenCalledWith(URL);
    expect(parseRoles).toHaveBeenCalledWith(script);
    expect(alert).not.toHaveBeenCalled();
  });

  it("shows an error when the request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const { wrapper, parseRoles, alert } = mountModal();
    await expect(wrapper.vm.handleURL(URL)).resolves.toBeUndefined();
    expect(parseRoles).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatch(/Error loading custom script/);
    expect(alert.mock.calls[0][0]).toMatch(/Failed to fetch/);
  });

  it("shows an error for a non-2xx response, even with a JSON body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(404, { error: "not found" })),
    );
    const { wrapper, parseRoles, alert } = mountModal();
    await wrapper.vm.handleURL(URL);
    expect(parseRoles).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatch(/404/);
  });

  it("shows an error when the response is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(200, "<html>nope</html>")),
    );
    const { wrapper, parseRoles, alert } = mountModal();
    await wrapper.vm.handleURL(URL);
    expect(parseRoles).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatch(/Error loading custom script/);
  });
});
