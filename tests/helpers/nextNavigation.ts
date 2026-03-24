import { vi } from "vitest";

type RouterMock = {
  push: ReturnType<typeof vi.fn>;
  replace: ReturnType<typeof vi.fn>;
  prefetch: ReturnType<typeof vi.fn>;
  back: ReturnType<typeof vi.fn>;
  refresh: ReturnType<typeof vi.fn>;
};

const router: RouterMock = {
  push: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
  back: vi.fn(),
  refresh: vi.fn(),
};

let pathname = "/";
let params: Record<string, string> = {};
let searchParams = new URLSearchParams();

const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => pathname,
  useParams: () => params,
  useSearchParams: () => searchParams,
  redirect,
  permanentRedirect: redirect,
}));

export function mockNextNavigation(options?: {
  pathname?: string;
  params?: Record<string, string>;
  searchParams?: URLSearchParams | string | Record<string, string>;
  router?: Partial<RouterMock>;
}) {
  pathname = options?.pathname ?? "/";
  params = options?.params ?? {};

  if (typeof options?.searchParams === "string") {
    searchParams = new URLSearchParams(options.searchParams);
  } else if (options?.searchParams instanceof URLSearchParams) {
    searchParams = new URLSearchParams(options.searchParams);
  } else if (options?.searchParams) {
    searchParams = new URLSearchParams(options.searchParams);
  } else {
    searchParams = new URLSearchParams();
  }

  Object.assign(router, options?.router);

  return {
    router,
    redirect,
  };
}

export function resetMockNextNavigation() {
  pathname = "/";
  params = {};
  searchParams = new URLSearchParams();
  router.push.mockReset();
  router.replace.mockReset();
  router.prefetch.mockReset();
  router.back.mockReset();
  router.refresh.mockReset();
  redirect.mockReset();
}
