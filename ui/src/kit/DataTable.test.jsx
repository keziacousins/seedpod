import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataTable } from "./DataTable.jsx";

const usage = (value, more) => ({ value, series: { t: [], cpu: [] }, field: "cpu", ...more });

const COLUMNS = [
  { key: "name", label: "Name", kind: "name", width: 248 },
  { key: "state", label: "Status", kind: "text", width: 150 },
  { key: "cpu", label: "CPU", kind: "usage", width: 146 },
  { key: "count", label: "Count", kind: "text" },
  { key: "tags", label: "Tags", kind: "tags" },
  { key: "address", label: "Address", kind: "link" },
];

const ROWS = [
  { id: "a", name: "alpha", sub: "Cluster, 3 nodes", tone: "ok", state: "Active", cpu: usage(9), count: 10, tags: ["dev"], address: { text: "alpha.test", href: "https://alpha.test" } },
  { id: "b", name: "bravo", sub: "Instance, 8 GB", tone: "warn", state: "Destroy scheduled", cpu: usage(91), count: 2, tags: [], address: "100.64.0.11" },
  { id: "c", name: "charlie", sub: "Cluster, 1 node", tone: "busy", state: "Provisioning", cpu: usage(null), count: "", tags: ["api"], address: "" },
];

const GROUPS = [
  { id: "all", label: "All", test: () => true },
  { id: "clusters", label: "Clusters", test: (row) => row.sub.startsWith("Cluster"), columns: COLUMNS.slice(0, 2) },
  { id: "attention", label: "Needs attention", test: (row) => row.tone === "warn" },
];

const table = (props) => <DataTable label="Filter fleet" columns={COLUMNS} rows={ROWS} {...props} />;

const bodyRows = () => [...document.querySelectorAll("tbody tr")];
const names = () => bodyRows().map((row) => row.querySelector("b").textContent);
const sortBy = (label) => fireEvent.click(screen.getByRole("button", { name: label }));
const type = (text) => fireEvent.input(screen.getByRole("searchbox"), { target: { value: text } });
const header = (label) => screen.getByRole("columnheader", { name: label });
const count = () => document.querySelector(".sp-table-count").textContent;
const groupButtons = () => within(screen.getByRole("group", { name: "Show" })).getAllByRole("button").map((b) => b.textContent);

afterEach(() => vi.useRealTimers());

describe("C2: sorting", () => {
  it("every column sorts, both ways, and says so with aria-sort", () => {
    render(table());
    expect(header("Name").getAttribute("aria-sort")).toBe("none");
    sortBy("Name");
    expect(header("Name").getAttribute("aria-sort")).toBe("ascending");
    sortBy("Name");
    expect(header("Name").getAttribute("aria-sort")).toBe("descending");
    expect(names()).toEqual(["charlie", "bravo", "alpha"]);
    expect(header("CPU").getAttribute("aria-sort")).toBe("none");
  });

  it("numbers sort as numbers, and a missing value is last both ways", () => {
    render(table());
    sortBy("Count");
    expect(names()).toEqual(["bravo", "alpha", "charlie"]);
    sortBy("Count");
    expect(names()).toEqual(["alpha", "bravo", "charlie"]);
  });

  it("a usage column starts with the largest, and no data stays last", () => {
    render(table());
    sortBy("CPU");
    expect(names()).toEqual(["bravo", "alpha", "charlie"]);
    sortBy("CPU");
    expect(names()).toEqual(["alpha", "bravo", "charlie"]);
  });

  it("takes a column's own sort value, with two endless ones kept in order", () => {
    const columns = [COLUMNS[0], { key: "left", label: "Time left", kind: "text", sortValue: (row) => row.minutes }];
    const rows = [
      { id: "1", name: "never", left: "Never", minutes: Infinity },
      { id: "2", name: "long", left: "11h", minutes: 660 },
      { id: "3", name: "also-never", left: "Never", minutes: Infinity },
      { id: "4", name: "short", left: "42m", minutes: 42 },
    ];
    render(<DataTable columns={columns} rows={rows} />);
    sortBy("Time left");
    expect(names()).toEqual(["short", "long", "never", "also-never"]);
  });
});

describe("C2: the filter", () => {
  it.each([
    ["ALPHA", ["alpha"]],
    ["8 gb", ["bravo"]],
    ["scheduled", ["bravo"]],
    ["91%", ["bravo"]],
    ["no data", ["charlie"]],
    ["api", ["charlie"]],
    ["100.64", ["bravo"]],
    ["alpha.test", ["alpha"]],
  ])("matches any visible text: %s", (text, expected) => {
    render(table());
    type(text);
    expect(names()).toEqual(expected);
  });

  it("a name column with wrap shows the name in full", () => {
    render(table({ columns: [{ ...COLUMNS[0], wrap: true }] }));
    expect(screen.getByText("alpha").className).toBe("sp-table-wrap");
  });

  it("a column with wrap shows its text in full, on more lines", () => {
    render(table({ columns: [COLUMNS[0], { key: "text", label: "Text", wrap: true }], rows: [{ id: "a", name: "a", text: "A long text" }] }));
    expect(screen.getByText("A long text").className).toBe("sp-table-wrap");
  });

  it("says how many of the rows show", () => {
    render(table());
    expect(count()).toBe("3 rows");
    type("alpha");
    expect(count()).toBe("1 of 3");
  });

  it('E3: repeats itself when nothing matches', () => {
    render(table());
    type("zulu");
    expect(screen.getByRole("status").textContent).toBe('Nothing matches "zulu".');
  });

  it("E3: an empty list says so, filtered or not", () => {
    render(table({ rows: [], emptyText: "No clusters yet.", view: { filter: "api" } }));
    expect(screen.getByRole("status").textContent).toBe("No clusters yet.");
  });
});

describe("C2: groups", () => {
  it("are buttons with counts that follow the filter", () => {
    render(table({ groups: GROUPS }));
    expect(groupButtons()).toEqual(["All 3", "Clusters 2", "Needs attention 1"]);
    type("alpha");
    expect(groupButtons()).toEqual(["All 1", "Clusters 1", "Needs attention 0"]);
  });

  it("may bring their own columns, and the filter then looks in those", () => {
    render(table({ groups: GROUPS }));
    type("api");
    expect(groupButtons()).toEqual(["All 1", "Clusters 0", "Needs attention 0"]);
    type("");
    fireEvent.click(screen.getByRole("button", { name: /Clusters/ }));
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Name", "Status"]);
    expect(names()).toEqual(["alpha", "charlie"]);
    expect(count()).toBe("2 rows");
  });

  it("an empty group says it is empty", () => {
    render(table({ groups: [{ id: "gone", label: "Destroyed", test: () => false }] }));
    expect(screen.getByRole("status").textContent).toBe("Nothing here yet.");
  });
});

describe("L8: a controlled view", () => {
  it("shows the view it is given and asks for the next one", () => {
    const onViewChange = vi.fn();
    const view = { filter: "a", group: "all", sort: { key: "name", dir: "desc" } };
    const { rerender } = render(table({ groups: GROUPS, view, onViewChange }));
    expect(screen.getByRole("searchbox").value).toBe("a");
    expect(names()).toEqual(["charlie", "bravo", "alpha"]);
    sortBy("Name");
    expect(onViewChange).toHaveBeenLastCalledWith({ ...view, sort: { key: "name", dir: "asc" } });
    expect(names()).toEqual(["charlie", "bravo", "alpha"]); // not until the view changes
    fireEvent.click(screen.getByRole("button", { name: /Needs/ }));
    expect(onViewChange).toHaveBeenLastCalledWith({ ...view, group: "attention" });
    rerender(table({ groups: GROUPS, view: { group: "attention" }, onViewChange }));
    expect(names()).toEqual(["bravo"]);
  });

  it("is kept inside the table otherwise, and still reported", () => {
    const onViewChange = vi.fn();
    render(table({ onViewChange }));
    type("br");
    expect(onViewChange).toHaveBeenLastCalledWith({ filter: "br" });
    expect(names()).toEqual(["bravo"]);
  });
});

describe("rows", () => {
  const hrefFor = (row) => `/clusters/${row.id}`;
  const stopRouter = () => {
    const router = vi.fn((event) => event.preventDefault());
    window.addEventListener("click", router);
    return [router, () => window.removeEventListener("click", router)];
  };

  it("K1: the name is a real link, and the whole row opens it", () => {
    const onOpen = vi.fn();
    render(table({ hrefFor, onOpen }));
    const link = screen.getByRole("link", { name: /alpha Cluster/ });
    expect(link.getAttribute("href")).toBe("/clusters/a");
    fireEvent.click(link);
    fireEvent.click(screen.getByText("Destroy scheduled"));
    expect(onOpen.mock.calls.map(([row]) => row.id)).toEqual(["a", "b"]);
  });

  it("a modified click opens a new tab and does not call back", () => {
    const onOpen = vi.fn();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const [, done] = stopRouter();
    render(table({ hrefFor, onOpen }));
    fireEvent.click(screen.getByText("Destroy scheduled"), { metaKey: true });
    fireEvent(screen.getByText("Destroy scheduled"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    fireEvent.click(screen.getByRole("link", { name: /alpha Cluster/ }), { ctrlKey: true }); // left to the browser
    expect(open.mock.calls).toEqual([
      ["/clusters/b", "_blank", "noopener"],
      ["/clusters/b", "_blank", "noopener"],
    ]);
    expect(onOpen).not.toHaveBeenCalled();
    done();
    open.mockRestore();
  });

  it("with no handler, a click on the row follows the link", () => {
    const [router, done] = stopRouter();
    render(table({ hrefFor }));
    fireEvent.click(screen.getByText("Destroy scheduled"));
    expect(router.mock.calls.map(([event]) => event.target.closest("a")?.getAttribute("href"))).toContain("/clusters/b");
    done();
  });

  it("a link in another cell does not open the row", () => {
    const onOpen = vi.fn();
    const [, done] = stopRouter();
    render(table({ hrefFor, onOpen }));
    const address = screen.getByRole("link", { name: "alpha.test" });
    expect([address.getAttribute("target"), address.getAttribute("rel")]).toEqual(["_blank", "noopener"]);
    fireEvent.click(address);
    expect(onOpen).not.toHaveBeenCalled();
    done();
  });

  it("K1: without an address the name is a button", () => {
    const onOpen = vi.fn();
    render(table({ onOpen }));
    fireEvent.click(screen.getByRole("button", { name: /bravo/ }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("marks the selected row", () => {
    render(table({ selectedKey: "b" }));
    expect(bodyRows().map((row) => row.getAttribute("aria-current"))).toEqual([null, "true", null]);
    expect(bodyRows()[1].className).toBe("sp-selected");
  });

  it("S3: a row with no state gets no mark, and the state is named only where it is not written", () => {
    const rows = [{ id: "s", name: "secret", tone: "none" }, ROWS[0]];
    const { rerender } = render(table({ rows }));
    expect(bodyRows()[0].querySelector("svg.sp-mark")).toBeNull();
    expect(screen.queryByRole("img", { name: "Active" })).toBeNull();
    rerender(table({ rows, columns: [COLUMNS[0]] }));
    expect(screen.getByRole("img", { name: "Active" })).toBeTruthy();
  });

  it("S4, S5: a figure is coloured only past its limit, and a missing one says no data", () => {
    const columns = [COLUMNS[0], COLUMNS[2], { key: "bytes", label: "Memory", kind: "usage" }];
    const rows = [
      { ...ROWS[1], bytes: usage(5e9, { max: "auto", text: "4.7 GiB" }) },
      { ...ROWS[0], bytes: undefined },
      { ...ROWS[2], bytes: usage(null, { max: "auto" }) },
    ];
    render(<DataTable columns={columns} rows={rows} />);
    const cells = bodyRows().map((row) => [...row.querySelectorAll(".sp-table-usage span")]);
    expect(cells.map((row) => row.map((cell) => [cell.textContent, /sp-t-\w+/.exec(cell.className)?.[0]]))).toEqual([
      [["91%", "sp-t-fail"], ["4.7 GiB", undefined]],
      [["9.0%", undefined], ["no data", "sp-t-none"]],
      [["no data", "sp-t-none"], ["no data", "sp-t-none"]],
    ]);
  });

  it("S4: a figure may have its own limits, and a second line that says what it is out of", () => {
    const own = { max: "auto", text: "460 MiB", detail: "of 512 MiB", limits: { warn: 384, high: 461 } };
    const rows = [
      { ...ROWS[0], cpu: usage(460, own) },
      { ...ROWS[1], cpu: usage(900, { ...own, detail: "no limit", limits: null }) },
      { ...ROWS[2], cpu: usage(null, own) },
    ];
    render(<DataTable columns={[COLUMNS[0], COLUMNS[2]]} rows={rows} />);
    const cells = bodyRows().map((row) => row.querySelector(".sp-table-usage"));
    expect(cells.map((cell) => /sp-t-\w+/.exec(cell.querySelector("span").className)?.[0])).toEqual(["sp-t-warn", undefined, "sp-t-none"]);
    expect(cells.map((cell) => cell.nextElementSibling.textContent)).toEqual(["of 512 MiB", "no limit", "of 512 MiB"]);
    expect(cells[0].title).toBe("460 MiB of 512 MiB");
  });

  it("an empty text cell shows a dash, a column may draw its own, and a row may tone a cell", () => {
    const columns = [
      COLUMNS[0],
      COLUMNS[3],
      { key: "note", label: "Note", kind: "text", render: (row) => <em>{row.id}!</em> },
    ];
    render(<DataTable columns={columns} rows={[ROWS[2], { ...ROWS[1], countTone: "warn" }]} />);
    expect(bodyRows()[0].cells[1].textContent).toBe("–");
    expect(bodyRows()[0].cells[2].innerHTML).toBe("<em>c!</em>");
    expect(bodyRows()[1].cells[1].firstChild.className).toContain("sp-t-warn");
  });
});

describe("a mono first column", () => {
  it("writes the name in mono and not in bold, and still filters and sorts on it", () => {
    const rows = [{ id: "p", name: "PORT" }, { id: "l", name: "LOG_LEVEL" }];
    render(<DataTable columns={[{ key: "name", label: "Variable", kind: "mono" }]} rows={rows} />);
    const written = () => bodyRows().map((row) => row.querySelector(".sp-table-two .sp-mono").textContent);
    expect(document.querySelector("tbody b")).toBeNull();
    sortBy("Variable");
    expect(written()).toEqual(["LOG_LEVEL", "PORT"]);
    type("port");
    expect(written()).toEqual(["PORT"]);
  });
});

describe("cut off cells", () => {
  it("a link, tags, a header and a figure each have a tooltip", () => {
    render(table({ rows: [{ ...ROWS[0], tags: ["dev", "main"] }] }));
    expect(screen.getByRole("link", { name: "alpha.test" }).title).toBe("alpha.test");
    expect(document.querySelector(".sp-table-tags").title).toBe("dev, main");
    expect(screen.getByRole("button", { name: "Status" }).title).toBe("Status");
    expect(document.querySelector(".sp-table-usage").title).toBe("9.0%");
  });
});

describe("an address from the API", () => {
  const linked = (href) => {
    render(<DataTable columns={[COLUMNS[0], COLUMNS[5]]} rows={[{ id: "a", name: "a", address: { text: "there", href } }]} />);
    expect(screen.getByText("there")).toBeTruthy();
    return screen.queryByRole("link", { name: "there" })?.getAttribute("href") ?? null;
  };

  it.each(["http://a.test", "https://a.test/x", "/clusters/1", "//a.test", "#there"])("is a link: %s", (href) => {
    expect(linked(href)).toBe(href);
  });

  it.each(["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "http://["])(
    "is only text: %s",
    (href) => expect(linked(href)).toBeNull(),
  );
});

describe("K2: Escape in the filter box", () => {
  it("empties it and keeps the key to itself, and only then lets it through", () => {
    render(table());
    type("alpha");
    const box = screen.getByRole("searchbox");
    expect(fireEvent.keyDown(box, { key: "Escape" })).toBe(false);
    expect(box.value).toBe("");
    expect(names()).toHaveLength(3);
    expect(fireEvent.keyDown(box, { key: "Escape" })).toBe(true);
  });
});

describe("usage figures", () => {
  it("every figure in a column is as wide as the longest, whatever the filter shows", () => {
    const line = (value, text) => usage(value, { text, max: "auto", series: { t: [1], cpu: [value] } });
    const rows = [
      { id: "a", name: "a", cpu: line(1, "8.0m") },
      { id: "b", name: "b", cpu: line(2, "380 MiB") },
      { id: "c", name: "c", cpu: usage(null) },
    ];
    render(<DataTable columns={[COLUMNS[0], COLUMNS[2]]} rows={rows} />);
    const widths = () => [...document.querySelectorAll(".sp-table-figure")].map((figure) => figure.style.minWidth);
    expect(widths()).toEqual(["max(42px, 7ch)", "max(42px, 7ch)"]);
    type("8.0m");
    expect(widths()).toEqual(["max(42px, 7ch)"]);
  });
});

describe("L2, L3: a covered list", () => {
  const props = { groups: GROUPS, hrefFor: (row) => `/${row.id}`, action: { label: "Create instance", onClick() {} } };

  it("keeps the same rows, sort and filter from one cover to the next", () => {
    const { rerender } = render(table(props));
    sortBy("Name");
    sortBy("Name");
    type("cluster");
    const before = bodyRows();
    for (const cover of ["names", "marks", "none"]) {
      rerender(table({ ...props, cover }));
      expect(bodyRows()).toEqual(before);
      bodyRows().forEach((row, i) => expect(row).toBe(before[i]));
      expect(names()).toEqual(["charlie", "alpha"]);
    }
    expect(screen.getByRole("searchbox").value).toBe("cluster");
  });

  it("in the strip of marks each link is named by the row's name", () => {
    render(table({ ...props, cover: "marks" }));
    expect(screen.getAllByRole("link", { name: /^(alpha|bravo|charlie)$/ })).toHaveLength(3);
    expect(document.querySelector(".sp-table").className).toContain("sp-table-marks");
  });
});

describe("C4: more buttons of the filter bar", () => {
  it("come before the action, and not on a short table", () => {
    const tools = <button type="button">Pause</button>;
    render(table({ tools, action: { label: "Create instance", onClick() {} } }));
    const bar = document.querySelector(".sp-table-end");
    expect([...bar.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Pause", "Create instance"]);
    cleanup();
    render(table({ embed: true, label: "Nodes", tools }));
    expect(document.querySelector("button[type=button]:not(.sp-table-sort)")).toBeNull();
  });
});

describe("C4: the list's action", () => {
  it("is the one filled button", () => {
    const onClick = vi.fn();
    render(table({ action: { label: "Create instance", onClick } }));
    const button = screen.getByRole("button", { name: "Create instance" });
    expect(button.className).toContain("sp-btn-primary");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("loading and errors", () => {
  const error = { message: "503: the database is locked", onRetry: vi.fn() };

  it('E1: shows the columns at once and "Loading" only after 300 ms', () => {
    vi.useFakeTimers();
    render(table({ rows: [], loading: true, groups: GROUPS }));
    expect(header("Name")).toBeTruthy();
    act(() => vi.advanceTimersByTime(299));
    expect(screen.getByRole("status").textContent).toBe("");
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status").textContent).toBe("Loading");
    expect(groupButtons()).toEqual(["All", "Clusters", "Needs attention"]); // no count yet: 0 would be a lie
    expect(count()).toBe("");
  });

  it("E2: a refresh keeps the rows, their order and the selection, and says nothing", () => {
    vi.useFakeTimers();
    const { rerender } = render(table({ selectedKey: "b" }));
    sortBy("Name");
    const before = bodyRows();
    rerender(table({ selectedKey: "b", loading: true }));
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("status").textContent).toBe("");
    bodyRows().forEach((row, i) => expect(row).toBe(before[i]));
    expect(bodyRows()[1].getAttribute("aria-current")).toBe("true");
  });

  it("E4: with no rows, shows the error and Try again, and no empty sentence", () => {
    render(table({ rows: [], error: { ...error, asOf: Date.now() } }));
    expect(screen.getByRole("alert").textContent).toBe("503: the database is locked");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(error.onRetry).toHaveBeenCalledOnce();
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.queryByText(/These rows/)).toBeNull();
    expect(count()).toBe("");
  });

  it("E4: keeps old rows and says how old they are, as time goes on", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T09:25:00Z"));
    render(table({ error: { ...error, asOf: "2026-12-22T09:21:00+00:00" } }));
    expect(names()).toHaveLength(3);
    expect(screen.getByText("These rows are 4m old.")).toBeTruthy();
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByText("These rows are 5m old.")).toBeTruthy();
  });

  it("K3: focus on Try again goes to the filter when the error goes, not to the page", () => {
    const view = render(table({ error }));
    screen.getByRole("button", { name: "Try again" }).focus();
    view.rerender(table({}));
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
  });

  it("W2: says less than a minute, not seconds", () => {
    render(table({ error: { ...error, asOf: Date.now() - 20000 } }));
    expect(screen.getByText("These rows are less than a minute old.")).toBeTruthy();
  });
});

describe("a list that is not complete", () => {
  it("a group whose rows are not here yet has no count, and shows Loading after 300 ms", () => {
    vi.useFakeTimers();
    render(table({ groups: [GROUPS[0], { id: "late", label: "Late", test: () => false, pending: true }] }));
    expect(groupButtons()[1]).toBe("Late");
    fireEvent.click(screen.getByRole("button", { name: "Late" }));
    expect(screen.queryByText("Loading")).toBeNull();
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
    act(() => vi.advanceTimersByTime(300));
    expect(screen.getByText("Loading")).toBeTruthy();
    vi.useRealTimers();
  });

  it("says under the list what is missing", () => {
    render(table({ notes: ["No figures: the server did not answer."] }));
    expect(document.querySelector(".sp-table-foot").textContent).toBe("No figures: the server did not answer.");
  });

  it("S5: a figure that is still being read is blank, not no data", () => {
    render(table({ rows: [{ ...ROWS[0], cpu: { pending: true } }] }));
    expect(document.querySelector("tbody").textContent).not.toContain("no data");
  });

  it("a cell may carry a warning, which the filter finds", () => {
    const columns = [COLUMNS[0], { key: "state", label: "Status", width: 100 }];
    const rows = [{ id: "a", name: "a", tone: "warn", state: "Active", stateNote: { text: "Not confirmed", detail: "Last seen 3 h ago" } }, { id: "b", name: "b", state: "Active" }];
    render(table({ columns, rows }));
    expect(screen.getByTitle("Last seen 3 h ago").textContent).toBe("Not confirmed");
    expect(screen.getByTitle("a, Active, Not confirmed")).toBeTruthy();
    type("confirmed");
    expect(names()).toEqual(["a"]);
  });
});

describe("L5: the short table in an overview", () => {
  it("has no filter bar, is named, and still sorts", () => {
    render(table({ embed: true, label: "Nodes", groups: GROUPS, action: { label: "Create instance" } }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create instance" })).toBeNull();
    expect(screen.getByRole("table", { name: "Nodes" })).toBeTruthy();
    sortBy("Name");
    expect(names()).toEqual(["alpha", "bravo", "charlie"]);
  });
});
