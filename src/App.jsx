import React, { useEffect, useState } from "react";

import {
  LayoutDashboard,
  Plus,
  Package,
  Users,
  CheckCircle2,
  FileBarChart2,
  Settings,
  Search,
  Trash2,
  Pencil,
  ImagePlus,
  Download,
  Upload,
  LogOut,
  Menu,
  X,
  Bell,
  Save,
} from "lucide-react";

import { jsPDF } from "jspdf";

import {
  cloud,
  supabase,
  localLoad,
  localSave,
  compress,
  today,
  dateLabel,
  addDays,
  daysTo,
  uid,
  getCloudData,
  upsertCloud,
  removeCloud,
  uploadPhoto,
  resolvePhoto,
  deadlineStatus,
} from "./data";

const tabs = [
  ["dashboard", "Dashboard", LayoutDashboard],
  ["orders", "Orders", Package],
  ["models", "Model Library", ImagePlus],
  ["makers", "Manufacturers", Users],
  ["completed", "Completed", CheckCircle2],
  ["reports", "Reports", FileBarChart2],
  ["settings", "Settings", Settings],
];

const blankOrder = () => ({
  id: uid(),
  customer: "Kalyan",
  phone: "",
  received_date: today(),
  hm_due: today(),
  invoice_due: today(),
  grams: "",
  ring_type: "Gents",
  ring_size: "",
  engraving: "",
  model_id: "",
  order_photo_path: "",
  outsourced: false,
  maker_id: "",
  buffer_days: 3,
  internal_due: "",
  notes: "",
  status: "active",
  completed_at: null,
  archived_month: null,
  received_from_maker: false,
  created_at: new Date().toISOString(),
});

const blankModel = () => ({
  id: uid(),
  code: "",
  name: "",
  photo_paths: [],
  notes: "",
});

const monthKey = (o) => (o.completed_at || o.created_at || "").slice(0, 7);

const dueOf = (o) => (o.outsourced ? o.internal_due : o.hm_due) || "";

function App() {
  const [reportReceipt, setReportReceipt] = useState(null);
  const [confirmSaved, setConfirmSaved] = useState(false);
  const [session, setSession] = useState(null);
  const [team, setTeam] = useState(null);
  const [loading, setLoading] = useState(cloud);
  const [error, setError] = useState("");
  const [data, setData] = useState(() =>
    cloud ? { orders: [], models: [], makers: [] } : localLoad(),
  );
  const [tab, setTab] = useState("dashboard");
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState(null);
  const [modal, setModal] = useState("");
  const [busy, setBusy] = useState(false);
  const [photos, setPhotos] = useState({});
  const [menu, setMenu] = useState(false);
  const [reportMonth, setReportMonth] = useState(today().slice(0, 7));
  const [notificationEnabled, setNotificationEnabled] = useState(
    () =>
      typeof Notification !== "undefined" &&
      Notification.permission === "granted",
  );

  const notify = (msg) => {
    setError(msg);
    setTimeout(() => setError(""), 6500);
  };

  // Browser deadline reminders (only while the app is open)
  useEffect(() => {
    if (!notificationEnabled || !("Notification" in window)) return;

    const check = () => {
      if (document.visibilityState === "hidden") return;

      const key = "gm-notified-" + today();
      let sent = [];
      try {
        sent = JSON.parse(localStorage.getItem(key) || "[]");
      } catch {
        // ignore corrupted storage
      }

      for (const o of data.orders) {
        if (o.status !== "active") continue;

        const deadlines = [
          ["Hallmark", o.hm_due],
          ["Invoice", o.invoice_due],
          ...(o.outsourced && !o.received_from_maker
            ? [["Manufacturer", o.internal_due]]
            : []),
        ];

        for (const [kind, due] of deadlines) {
          const days = daysTo(due);
          const token = o.id + ":" + kind + ":" + days;
          if (![-1, 0, 1, 3].includes(days) || sent.includes(token)) continue;

          try {
            const when =
              days < 0
                ? "Overdue"
                : days === 0
                  ? "Due today"
                  : `Due in ${days} day(s)`;
            new Notification("GMakers Manager " + kind + " reminder", {
              body: `${o.engraving} ${when}`,
            });
            sent.push(token);
          } catch {
            // ignore notification failures
          }
        }
      }

      try {
        localStorage.setItem(key, JSON.stringify(sent));
      } catch {
        // ignore storage failures
      }
    };

    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    const timer = setInterval(check, 60000);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [notificationEnabled, data.orders]);

  const enableAlerts = async () => {
    if (!("Notification" in window)) {
      return notify("Notifications are not supported in this browser.");
    }
    const result = await Notification.requestPermission();
    setNotificationEnabled(result === "granted");
    notify(
      result === "granted"
        ? "Alerts enabled while app is open."
        : "Notification permission not granted.",
    );
  };

  // Auth session
  useEffect(() => {
    if (!cloud) return;
    supabase.auth.getSession().then(({ data: auth }) => {
      setSession(auth.session);
      setLoading(false);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  // Load profile + cloud data once signed in
  useEffect(() => {
    if (!cloud || !session) return;
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const { data: t, error: e } = await supabase
          .from("profiles")
          .select("team_id,role")
          .eq("id", session.user.id)
          .single();
        if (e) throw e;
        if (alive) {
          setTeam(t);
          setData(await getCloudData());
        }
      } catch (e) {
        notify("Cloud setup: " + e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [session?.user?.id]);

  // Local persistence
  useEffect(() => {
    if (cloud || loading) return;
    try {
      localSave(data);
    } catch (e) {
      notify(e.message);
    }
  }, [data, loading]);

  // Realtime sync
  useEffect(() => {
    if (!cloud || !team) return;
    const refresh = () =>
      getCloudData()
        .then(setData)
        .catch(() => {});
    const channel = supabase.channel("team-changes");
    ["orders", "models", "makers"].forEach((table) => {
      channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        refresh,
      );
    });
    channel.subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [team?.team_id]);

  // Resolve photo URLs
  useEffect(() => {
    let active = true;
    const run = async () => {
      const next = {};
      for (const m of data.models) {
        for (const p of m.photo_paths || []) {
          if (!next[p]) {
            try {
              next[p] = cloud ? await resolvePhoto(p) : p;
            } catch {
              // skip photos that fail to resolve
            }
          }
        }
      }
      for (const o of data.orders) {
        const p = o.order_photo_path;
        if (p && !next[p]) {
          try {
            next[p] = cloud ? await resolvePhoto(p) : p;
          } catch {
            // skip photos that fail to resolve
          }
        }
      }
      if (active) setPhotos(next);
    };
    run();
    return () => {
      active = false;
    };
  }, [data.models, data.orders]);

  const save = async (table, record) => {
    setReportReceipt(null);
    setConfirmSaved(false);
    setBusy(true);
    try {
      const item = { ...record };
      if (table === "orders") {
        item.grams = item.grams === "" ? null : Number(item.grams);
        item.buffer_days = Number(item.buffer_days) || 0;
        item.internal_due = item.outsourced
          ? addDays(item.hm_due, -item.buffer_days)
          : null;
        if (item.outsourced) {
          const selectedMaker = data.makers.find(
            (m) => String(m.id) === String(item.maker_id),
          );

          if (!selectedMaker) {
            throw new Error("Please select a valid manufacturer.");
          }

          item.maker_id = selectedMaker.id;
        } else {
          item.maker_id = null;
        }
        item.model_id = item.model_id || null;
      }
      if (cloud) {
        item.team_id = team.team_id;
        await upsertCloud(table, item);
        setData(await getCloudData());
      } else {
        setData((d) => ({
          ...d,
          [table]: [item, ...d[table].filter((x) => x.id !== item.id)],
        }));
      }
      setModal("");
      setEdit(null);
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (table, id) => {
    if (
      table === "orders" &&
      data.orders.find((o) => o.id === id)?.status === "completed"
    ) {
      notify(
        "Completed orders can only be deleted after a verified monthly PDF from Reports.",
      );
      return;
    }
    if (
      !window.confirm("Delete this record permanently? This cannot be undone.")
    )
      return;
    try {
      if (cloud) {
        await removeCloud(table, id);
        setData(await getCloudData());
      } else {
        setData((d) => ({
          ...d,
          [table]: d[table].filter((x) => x.id !== id),
        }));
      }
    } catch (e) {
      notify(e.message);
    }
  };

  const updateOrder = async (o, patch) => save("orders", { ...o, ...patch });

  const open = (kind, item) => {
    setEdit(
      item ||
        (kind === "orders"
          ? blankOrder()
          : kind === "models"
            ? blankModel()
            : { id: uid(), name: "", phone: "" }),
    );
    setModal(kind);
  };

  const orders = data.orders;
  const active = orders.filter((o) => o.status === "active");
  const completed = orders.filter(
    (o) => o.status === "completed" && !o.archived_month,
  );
  const overdue = active.filter(
    (o) =>
      deadlineStatus(o).tone === "red" ||
      (o.outsourced && !o.received_from_maker && daysTo(o.internal_due) < 0),
  );
  const soon = active.filter((o) => {
    const d = daysTo(o.outsourced ? o.internal_due : o.hm_due);
    return d !== null && d >= 0 && d <= 3;
  });

  const filtered = (arr) =>
    arr.filter((o) => {
      const model = data.models.find((m) => m.id === o.model_id);
      return [o.customer, o.engraving, o.phone, model?.name, model?.code]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase());
    });

  const download = (filename, contents, mime) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([contents], { type: mime }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };

  const exportBackup = () =>
    download(
      "gmakers-manager-backup-" + today() + ".json",
      JSON.stringify(
        { version: 1, exported_at: new Date().toISOString(), ...data },
        null,
        2,
      ),
      "application/json",
    );

  const importBackup = async (file) => {
    if (cloud) {
      return notify(
        "Bulk restore is available in local demo only. Use the Supabase dashboard for cloud restores.",
      );
    }
    try {
      const obj = JSON.parse(await file.text());
      if (
        !Array.isArray(obj.orders) ||
        !Array.isArray(obj.models) ||
        !Array.isArray(obj.makers)
      ) {
        throw Error("Invalid backup");
      }
      if (!window.confirm("Replace all local data with this backup?")) return;
      setData({ orders: obj.orders, models: obj.models, makers: obj.makers });
      notify("Backup imported successfully");
    } catch (e) {
      notify(e.message);
    }
  };

  const months = [
    ...new Set(orders.filter((o) => o.status === "completed").map(monthKey)),
  ]
    .sort()
    .reverse();
  const monthOrders = orders.filter(
    (o) => o.status === "completed" && monthKey(o) === reportMonth,
  );

  const report = async () => {
    if (!monthOrders.length)
      return notify("No completed orders for this month.");

    const snapshot = monthOrders.map((o) => ({
      id: o.id,
      completed_at: o.completed_at,
      updated_at: o.updated_at || null,
      order_photo_path: o.order_photo_path || "",
    }));

    const doc = new jsPDF({ unit: "mm", format: "a4" });

    for (let i = 0; i < monthOrders.length; i++) {
      const o = monthOrders[i];
      if (i) doc.addPage();

      const m = data.models.find((x) => x.id === o.model_id);
      const model = o.order_photo_path
        ? "NEW_MODEL_00"
        : m
          ? `${m.code} ${m.name}`
          : "Unknown model";

      doc.setFontSize(18);
      doc.text("GMakers Manager", 15, 19);
      doc.setFontSize(11);
      doc.text(
        `Completed orders: ${reportMonth} | ${i + 1} of ${monthOrders.length}`,
        15,
        28,
      );
      doc.setFontSize(15);
      doc.text(`ENGRAVING: ${String(o.engraving || "").slice(0, 55)}`, 15, 42);

      const lines = [
        ["Order received", dateLabel(o.received_date)],
        ["HM due", dateLabel(o.hm_due)],
        ["Invoice completion due", dateLabel(o.invoice_due)],
        ["Ring weight", `${o.grams ?? ""} gm`],
        ["Ring type", o.ring_type],
        ["Ring size", o.ring_size || ""],
        ["Model", model],
      ];
      doc.setFontSize(11);
      lines.forEach(([k, v], j) => {
        doc.text(`${k}: ${String(v)}`, 15, 56 + j * 9);
      });

      const path = o.order_photo_path || m?.photo_paths?.[0];
      let src = path ? photos[path] || path : "";
      if (src && !src.startsWith("data:")) {
        try {
          src = await resolvePhoto(path);
        } catch {
          src = "";
        }
      }

      if (src) {
        try {
          const img = new Image();
          img.crossOrigin = "anonymous";
          await new Promise((ok, bad) => {
            img.onload = ok;
            img.onerror = bad;
            img.src = src;
          });
          const c = document.createElement("canvas");
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          c.getContext("2d").drawImage(img, 0, 0);
          doc.addImage(c.toDataURL("image/jpeg", 0.8), "JPEG", 15, 130, 85, 85);
        } catch {
          notify("Photo could not be embedded. PDF was NOT generated.");
          return;
        }
      } else {
        notify("An order has no available ring photo. PDF was NOT generated.");
        return;
      }

      doc.setFontSize(9);
      doc.text(
        `Order ID: ${o.id} | Completed: ${(o.completed_at || "").slice(0, 10)}`,
        15,
        277,
      );
    }

    doc.save(`GMakers-Manager-Completed-${reportMonth}.pdf`);
    setReportReceipt({ month: reportMonth, snapshot });
    setConfirmSaved(false);
  };

  const deleteReported = async () => {
    if (!reportReceipt || reportReceipt.month !== reportMonth || !confirmSaved)
      return;
    const list = reportReceipt.snapshot;
    if (!list.length) return;
    if (
      !window.confirm(
        `PERMANENTLY delete exactly ${list.length} completed orders printed in the downloaded ${reportMonth} PDF? Confirm the PDF is on your phone AND computer. This cannot be undone.`,
      )
    )
      return;

    setBusy(true);
    try {
      const current = cloud ? (await getCloudData()).orders : data.orders;
      const eligible = list.filter((x) =>
        current.some(
          (o) =>
            o.id === x.id &&
            o.status === "completed" &&
            o.completed_at === x.completed_at &&
            (!cloud || o.updated_at === x.updated_at),
        ),
      );
      if (eligible.length !== list.length) {
        throw Error(
          "One or more orders changed after PDF generation. Generate a fresh PDF before deleting.",
        );
      }

      if (cloud) {
        // A single database transaction verifies the entire snapshot and deletes exactly those rows.
        const { data: deletedPaths, error: rpcError } = await supabase.rpc(
          "delete_reported_orders",
          { p_month: reportMonth, p_orders: list },
        );
        if (rpcError) {
          throw new Error(
            "Database cleanup failed: " +
              rpcError.message +
              " (run the supplied SQL migration first)",
          );
        }
        setData(await getCloudData());

        const paths = (deletedPaths || []).filter(Boolean);
        if (paths.length) {
          const { error: photoError } = await supabase.storage
            .from("ring-models")
            .remove(paths);
          if (photoError) {
            notify(
              "Orders deleted, but temporary photo cleanup failed. Remove orphaned photos in Supabase Storage: " +
                photoError.message,
            );
          } else {
            notify(
              "Reported orders and their temporary photos deleted. Permanent model photos preserved.",
            );
          }
        } else {
          notify("Reported orders deleted. Permanent model photos preserved.");
        }
      } else {
        setData((d) => ({
          ...d,
          orders: d.orders.filter((o) => !eligible.some((x) => x.id === o.id)),
        }));
        notify("Reported completed orders deleted from local demo.");
      }

      setReportReceipt(null);
      setConfirmSaved(false);
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (cloud && !session) return <Auth />;

  const listProps = { data, photos, open, updateOrder, remove };
  const alertCount = soon.length + overdue.length;

  return (
    <div className="app">
      <aside className={"sidebar " + (menu ? "show" : "")}>
        <div className="brand">
          <img
            className="brandmark"
            src="/logo.png"
            alt="GMakers Manager logo"
          />
          <div>
            <strong>GMakers Manager</strong>
            <small>Manufacturing Manager</small>
          </div>
        </div>
        <nav>
          {tabs.map(([id, label, Icon]) => (
            <button
              key={id}
              className={tab === id ? "selected" : ""}
              onClick={() => {
                setTab(id);
                setMenu(false);
                setQuery("");
              }}
            >
              <Icon size={19} />
              {label}
            </button>
          ))}
        </nav>
        <div className="sidefoot">
          {cloud ? "Team cloud mode" : "Local demo mode"}
          <br />
          <small>{cloud ? "Shared data" : "Data stays on this device"}</small>
        </div>
      </aside>

      <div className="main">
        <header>
          <button className="iconbtn mobile" onClick={() => setMenu((m) => !m)}>
            <Menu />
          </button>
          <div>
            <h1>{tabs.find((x) => x[0] === tab)?.[1]}</h1>
            <p>
              {new Date().toLocaleDateString("en-IN", {
                weekday: "long",
                day: "2-digit",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>
          <div className="headright">
            {alertCount > 0 && (
              <span className="pill warning">
                <Bell size={15} />
                {alertCount} alerts
              </span>
            )}
            <span className="pill">{cloud ? "Team" : "Demo"}</span>
          </div>
        </header>

        {error && (
          <div className="toast" role="alert">
            {error}
            <button onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}

        {loading ? (
          <div className="empty">Loading data...</div>
        ) : (
          <main>
            {tab === "dashboard" && (
              <>
                <div className="hero">
                  <div>
                    <span className="eyebrow">WORKSHOP OVERVIEW</span>
                    <h2>Every ring, right on time.</h2>
                    <p>
                      Keep orders, engraving details, and deadlines in one
                      place.
                    </p>
                  </div>
                  <button className="primary" onClick={() => open("orders")}>
                    <Plus size={18} /> New order
                  </button>
                </div>

                <div className="deadline-legend">
                  <span className="green">Before HM</span>
                  <span className="yellow">HM today</span>
                  <span className="orange">HM passed / invoice today</span>
                  <span className="red">Invoice overdue</span>
                </div>

                <div className="stats">
                  {[
                    ["Active Orders", active.length, "active"],
                    ["Due in 3 days", soon.length, "soon"],
                    ["Overdue", overdue.length, "late"],
                    [
                      "Completed this month",
                      orders.filter(
                        (o) =>
                          o.status === "completed" &&
                          monthKey(o) === today().slice(0, 7),
                      ).length,
                      "done",
                    ],
                  ].map(([label, n, c]) => (
                    <div className={"stat " + c} key={label}>
                      <span>{label}</span>
                      <strong>{n}</strong>
                    </div>
                  ))}
                </div>

                <div className="panel">
                  <div className="panelhead">
                    <h3>Priority orders</h3>
                    <button className="link" onClick={() => setTab("orders")}>
                      View all →
                    </button>
                  </div>
                  <OrderList
                    items={[...active]
                      .sort((a, b) => dueOf(a).localeCompare(dueOf(b)))
                      .slice(0, 8)}
                    {...listProps}
                  />
                </div>
              </>
            )}

            {tab === "orders" && (
              <>
                <div className="toolbar">
                  <div className="search">
                    <Search size={18} />
                    <input
                      placeholder="Search customer, engraving, model..."
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <button className="primary" onClick={() => open("orders")}>
                    <Plus size={18} /> New order
                  </button>
                </div>
                <div className="panel">
                  <div className="panelhead">
                    <h3>Active orders ({active.length})</h3>
                    <span className="muted">
                      Green: before HM · Yellow: HM today · Orange: invoice
                      approaching/due · Red: invoice overdue. Maker deadline
                      shown separately.
                    </span>
                  </div>
                  <OrderList items={filtered(active)} {...listProps} />
                </div>
              </>
            )}

            {tab === "models" && (
              <>
                <div className="toolbar">
                  <div className="search">
                    <Search size={18} />
                    <input
                      placeholder="Search model number or name"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <button className="primary" onClick={() => open("models")}>
                    <Plus size={18} /> Add model
                  </button>
                </div>
                <div className="modelgrid">
                  {data.models
                    .filter((m) =>
                      (m.name + " " + m.code)
                        .toLowerCase()
                        .includes(query.toLowerCase()),
                    )
                    .map((m) => (
                      <div className="modelcard" key={m.id}>
                        <div className="modelphoto">
                          {m.photo_paths?.[0] && photos[m.photo_paths[0]] ? (
                            <img src={photos[m.photo_paths[0]]} alt={m.name} />
                          ) : (
                            <ImagePlus size={38} />
                          )}
                        </div>
                        <div className="modeldetails">
                          <strong>{m.name}</strong>
                          <span>
                            #{m.code} · {m.photo_paths?.length || 0} photos
                          </span>
                          <div className="actions">
                            <button onClick={() => open("models", m)}>
                              <Pencil size={15} /> Edit
                            </button>
                            <button onClick={() => remove("models", m.id)}>
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  {!data.models.length && (
                    <div className="empty">
                      Add your first model (e.g. Racer or Shine), then upload
                      its photo.
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === "makers" && (
              <>
                <div className="toolbar">
                  <p className="muted">
                    External manufacturers receiving outsourced work
                  </p>
                  <button className="primary" onClick={() => open("makers")}>
                    <Plus size={18} /> Add manufacturer
                  </button>
                </div>
                <div className="panel">
                  {data.makers.length ? (
                    data.makers.map((m) => (
                      <div className="makerrow" key={m.id}>
                        <div>
                          <strong>{m.name}</strong>
                          <small>
                            {m.phone || "No phone number"} ·{" "}
                            {active.filter((o) => o.maker_id === m.id).length}{" "}
                            active orders
                          </small>
                        </div>
                        <div className="actions">
                          <button onClick={() => open("makers", m)}>
                            <Pencil size={16} />
                          </button>
                          <button onClick={() => remove("makers", m.id)}>
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="empty">No manufacturers added yet.</div>
                  )}
                </div>
              </>
            )}

            {tab === "completed" && (
              <div className="panel">
                <div className="panelhead">
                  <h3>Completed, awaiting archive ({completed.length})</h3>
                  <button className="link" onClick={() => setTab("reports")}>
                    Monthly reports →
                  </button>
                </div>
                <OrderList items={completed} {...listProps} />
              </div>
            )}

            {tab === "reports" && (
              <>
                <div className="panel report">
                  <h3>Monthly completed orders only</h3>
                  <p className="muted">
                    One page per ring completed in the selected month, including
                    its engraving and picture. Pending orders are excluded.
                    Download, verify, and save copies on your phone and computer
                    before using the separate Delete button.
                  </p>
                  <label>
                    Completion month
                    <select
                      value={reportMonth}
                      onChange={(e) => {
                        setReportMonth(e.target.value);
                        setReportReceipt(null);
                        setConfirmSaved(false);
                      }}
                    >
                      {[...new Set([today().slice(0, 7), ...months])]
                        .sort()
                        .reverse()
                        .map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="stats">
                    <div className="stat">
                      <span>Completed orders</span>
                      <strong>{monthOrders.length}</strong>
                    </div>
                    <div className="stat">
                      <span>Total gold weight</span>
                      <strong>
                        {monthOrders
                          .reduce((a, o) => a + Number(o.grams || 0), 0)
                          .toFixed(3)}{" "}
                        <small>gm</small>
                      </strong>
                    </div>
                  </div>
                  <div className="actions">
                    <button
                      className="primary"
                      onClick={report}
                      disabled={!monthOrders.length}
                    >
                      <Download size={17} /> Generate &amp; download PDF
                    </button>
                  </div>

                  {reportReceipt?.month === reportMonth && (
                    <div className="panel">
                      <p>
                        <strong>Separate cleanup step:</strong> Open the
                        downloaded PDF, verify every order and picture, and save
                        a backup copy before continuing.
                      </p>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={confirmSaved}
                          onChange={(e) => setConfirmSaved(e.target.checked)}
                        />
                        I have opened and checked this PDF and saved copies on
                        BOTH my phone and computer.
                      </label>
                      <div className="actions">
                        <button
                          onClick={deleteReported}
                          disabled={!confirmSaved || busy}
                        >
                          <Trash2 size={17} /> Delete only the{" "}
                          {reportReceipt.snapshot.length} orders in this PDF
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="panel">
                  <h3>Completed orders in this month</h3>
                  <OrderList items={monthOrders} {...listProps} />
                </div>
              </>
            )}

            {tab === "settings" && (
              <div className="panel settings">
                <h3>App settings and data</h3>
                <p>
                  <strong>Storage:</strong>{" "}
                  {cloud
                    ? "Supabase cloud (shared with team)"
                    : "Local browser storage (single device)"}
                </p>
                <p className="muted">
                  In demo mode, browser storage may be cleared. Export a backup
                  regularly. In cloud mode, use database backups and storage
                  exports.
                </p>
                <div className="actions">
                  <button onClick={enableAlerts}>
                    <Bell size={17} /> Enable on-screen notifications
                  </button>
                  <button onClick={exportBackup}>
                    <Download size={17} /> Export JSON backup
                  </button>
                  {!cloud && (
                    <label className="buttonlabel">
                      <Upload size={17} /> Import JSON backup
                      <input
                        hidden
                        type="file"
                        accept=".json, application/json"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) importBackup(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  )}
                  {cloud && (
                    <button onClick={() => supabase.auth.signOut()}>
                      <LogOut size={17} /> Sign out
                    </button>
                  )}
                </div>
                <p className="muted">
                  Deadline alerts appear in the dashboard when you open the app.
                  Browser alerts are available while the app is open. True
                  background push requires a push service and scheduled server
                  task; no paid notification service is required, but hosting
                  limits apply.
                </p>
              </div>
            )}
          </main>
        )}
      </div>

      {modal && (
        <Editor
          {...{
            modal,
            edit,
            setEdit,
            setModal,
            save,
            busy,
            data,
            cloud,
            team,
            notify,
            photos,
          }}
        />
      )}
    </div>
  );
}

function OrderList({ items, data, photos, open, updateOrder, remove }) {
  if (!items.length) return <div className="empty">No orders here yet.</div>;

  return (
    <div className="orderlist">
      {items.map((o) => {
        const model = data.models.find((m) => m.id === o.model_id);
        const maker = data.makers.find((m) => m.id === o.maker_id);
        const status = deadlineStatus(o);
        const makerDays = o.outsourced ? daysTo(o.internal_due) : null;
        const photoKey = o.order_photo_path || model?.photo_paths?.[0];
        const photoSrc = photoKey ? photos[photoKey] : null;
        const modelLabel = o.order_photo_path
          ? "NEW_MODEL_00"
          : model
            ? `${model.code} ${model.name}`
            : "No model";

        return (
          <div
            className={
              "orderrow " +
              (o.outsourced ? "outsourced" : "") +
              " deadline-" +
              status.tone
            }
            key={o.id}
          >
            <div className="thumb">
              {photoSrc ? (
                <img src={photoSrc} alt="Ring" />
              ) : (
                <Package size={24} />
              )}
            </div>

            <div className="orderinfo">
              <div className="ordername">
                <strong>{o.engraving || "No engraving"}</strong>
                {o.outsourced && <span className="tag">Outsourced</span>}
                {o.archived_month && <span className="tag">Archived</span>}
              </div>
              <div className="muted">
                {o.customer || "No customer"} · {modelLabel} · {o.grams ?? "-"}{" "}
                gm
              </div>
              <small>
                {o.ring_type} · Size {o.ring_size || "-"}
                {maker ? " · " + maker.name : ""}
                {o.outsourced && o.received_from_maker
                  ? " · Received from maker"
                  : ""}
              </small>
            </div>

            <div className="due">
              <small>HM: {dateLabel(o.hm_due)}</small>
              <small>Invoice: {dateLabel(o.invoice_due)}</small>
              {o.status === "active" && (
                <span className={"deadline-label " + status.tone}>
                  {status.label}
                </span>
              )}
              {o.status === "active" && o.outsourced && (
                <small className={makerDays < 0 ? "maker-late" : "maker-due"}>
                  Maker: {dateLabel(o.internal_due)}
                  {makerDays < 0 ? " - LATE" : ""}
                </small>
              )}
            </div>

            <div className="actions orderactions">
              {o.status === "active" && (
                <>
                  {o.outsourced && !o.received_from_maker && (
                    <button
                      title="Received from manufacturer"
                      onClick={() =>
                        updateOrder(o, { received_from_maker: true })
                      }
                    >
                      Received
                    </button>
                  )}
                  <button
                    className="success"
                    onClick={() => {
                      if (window.confirm("Mark this order as completed?")) {
                        updateOrder(o, {
                          status: "completed",
                          completed_at: new Date().toISOString(),
                        });
                      }
                    }}
                  >
                    <CheckCircle2 size={16} /> Complete
                  </button>
                </>
              )}
              {o.status === "completed" && !o.archived_month && (
                <button
                  onClick={() =>
                    updateOrder(o, { status: "active", completed_at: null })
                  }
                >
                  Reopen
                </button>
              )}
              <button title="Edit" onClick={() => open("orders", o)}>
                <Pencil size={16} />
              </button>
              {o.status === "active" && (
                <button title="Delete" onClick={() => remove("orders", o.id)}>
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Editor({
  modal,
  edit,
  setEdit,
  setModal,
  save,
  busy,
  data,
  cloud,
  team,
  notify,
  photos,
}) {
  const patch = (k, v) => setEdit((e) => ({ ...e, [k]: v }));
  const [uploading, setUploading] = useState(false);

  const onOrderPhoto = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      if (!file.type.startsWith("image/")) throw Error("Select a photo");
      const path = cloud
        ? await uploadPhoto(file, team.team_id, edit.id)
        : await compress(file);
      patch("order_photo_path", path);
    } catch (e) {
      notify(e.message);
    } finally {
      setUploading(false);
    }
  };

  const onPhotos = async (files) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const paths = [];
      for (const file of Array.from(files)) {
        if (!file.type.startsWith("image/")) {
          throw Error("Select image files only");
        }
        paths.push(
          cloud
            ? await uploadPhoto(file, team.team_id, edit.id)
            : await compress(file),
        );
      }
      patch("photo_paths", [...(edit.photo_paths || []), ...paths]);
    } catch (e) {
      notify(e.message);
    } finally {
      setUploading(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    if (modal === "orders" && !edit.engraving.trim()) {
      return notify("Engraving name is required");
    }
    if (modal === "orders" && !edit.model_id && !edit.order_photo_path) {
      return notify("Choose a model or upload a NEW_MODEL_00 photo");
    }
    if (
      modal === "models" &&
      data.models.some(
        (m) =>
          (m.code || "").trim().toLowerCase() ===
            edit.code.trim().toLowerCase() && m.id !== edit.id,
      )
    ) {
      return notify("Model number must be unique");
    }
    save(modal, edit);
  };

  const selectedModel = data.models.find((x) => x.id === edit.model_id);
  const previewPath = edit.model_id
    ? selectedModel?.photo_paths?.[0]
    : edit.order_photo_path;
  const previewSrc = previewPath
    ? previewPath.startsWith("data:")
      ? previewPath
      : photos[previewPath]
    : null;

  return (
    <div
      className="overlay"
      onMouseDown={(e) => e.target === e.currentTarget && setModal("")}
    >
      <div className="dialog">
        <div className="dialoghead">
          <h2>
            {modal === "orders"
              ? "Ring order"
              : modal === "models"
                ? "Ring model"
                : "Manufacturer"}
          </h2>
          <button className="iconbtn" onClick={() => setModal("")}>
            <X />
          </button>
        </div>

        <form onSubmit={submit}>
          <div className="fields">
            {modal === "orders" && (
              <>
                <label>
                  Customer / jewellery shop *
                  <input
                    required
                    value={edit.customer}
                    onChange={(e) => patch("customer", e.target.value)}
                  />
                </label>
                <label>
                  Customer phone
                  <input
                    type="tel"
                    value={edit.phone || ""}
                    onChange={(e) => patch("phone", e.target.value)}
                  />
                </label>
                <label>
                  Order received
                  <input
                    required
                    type="date"
                    value={edit.received_date}
                    onChange={(e) => patch("received_date", e.target.value)}
                  />
                </label>
                <label>
                  Hallmark due
                  <input
                    required
                    type="date"
                    value={edit.hm_due}
                    onChange={(e) => patch("hm_due", e.target.value)}
                  />
                </label>
                <label>
                  Invoice completion due
                  <input
                    required
                    type="date"
                    value={edit.invoice_due}
                    onChange={(e) => patch("invoice_due", e.target.value)}
                  />
                </label>
                <label>
                  Gold weight (gm)
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    required
                    value={edit.grams ?? ""}
                    onChange={(e) => patch("grams", e.target.value)}
                  />
                </label>
                <label>
                  Ring type
                  <select
                    value={edit.ring_type}
                    onChange={(e) => patch("ring_type", e.target.value)}
                  >
                    <option>Gents</option>
                    <option>Ladies</option>
                  </select>
                </label>
                <label>
                  Ring size
                  <select
                    required
                    value={edit.ring_size || ""}
                    onChange={(e) => patch("ring_size", e.target.value)}
                  >
                    <option value="">Choose size</option>
                    {Array.from({ length: 40 }, (_, i) => (
                      <option key={i + 1} value={String(i + 1)}>
                        {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="full important">
                  ENGRAVING NAME - CHECK SPELLING
                  <input
                    required
                    value={edit.engraving}
                    onChange={(e) => patch("engraving", e.target.value)}
                    placeholder="Exact text to engrave"
                  />
                </label>
                <label>
                  Ring model
                  <select
                    value={edit.model_id || ""}
                    onChange={(e) => patch("model_id", e.target.value)}
                  >
                    <option value="">
                      Other / NEW_MODEL_00 (upload picture)
                    </option>
                    {data.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.code} - {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!edit.model_id && (
                  <label className="full">
                    NEW_MODEL_00 - take photo or choose from gallery
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => onOrderPhoto(e.target.files?.[0])}
                      disabled={uploading}
                    />
                    {edit.order_photo_path && (
                      <small style={{ color: "green" }}>
                        Picture attached to this order
                      </small>
                    )}
                  </label>
                )}
                <div className="preview">
                  {previewSrc ? (
                    <img src={previewSrc} alt="Selected ring" />
                  ) : (
                    <span>Ring photo preview</span>
                  )}
                </div>
                <label className="check full">
                  <input
                    type="checkbox"
                    checked={!!edit.outsourced}
                    onChange={(e) => patch("outsourced", e.target.checked)}
                  />{" "}
                  Outsourced to another manufacturer
                </label>
                {edit.outsourced && (
                  <>
                    <label>
                      Manufacturer
                      <select
                        required
                        value={edit.maker_id || ""}
                        onChange={(e) => patch("maker_id", e.target.value)}
                      >
                        <option value="">Select manufacturer</option>
                        {data.makers.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Safety buffer (days)
                      <input
                        type="number"
                        min="0"
                        max="60"
                        value={edit.buffer_days}
                        onChange={(e) => patch("buffer_days", e.target.value)}
                      />
                    </label>
                    <p className="full muted">
                      Manufacturer due:{" "}
                      {dateLabel(
                        addDays(edit.hm_due, -Number(edit.buffer_days || 0)),
                      )}
                    </p>
                    <label className="check full">
                      <input
                        type="checkbox"
                        checked={!!edit.received_from_maker}
                        onChange={(e) =>
                          patch("received_from_maker", e.target.checked)
                        }
                      />{" "}
                      Received back from manufacturer
                    </label>
                  </>
                )}
                <label className="full">
                  Notes
                  <textarea
                    rows="3"
                    value={edit.notes || ""}
                    onChange={(e) => patch("notes", e.target.value)}
                  />
                </label>
              </>
            )}

            {modal === "models" && (
              <>
                <label>
                  Model number *
                  <input
                    required
                    value={edit.code}
                    onChange={(e) => patch("code", e.target.value)}
                    placeholder="e.g. 101"
                  />
                </label>
                <label>
                  Model name *
                  <input
                    required
                    value={edit.name}
                    onChange={(e) => patch("name", e.target.value)}
                    placeholder="e.g. Racer"
                  />
                </label>
                <label className="full">
                  Model photos (multiple allowed)
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => onPhotos(e.target.files)}
                    disabled={uploading}
                  />
                  {uploading && <small>Compressing and uploading...</small>}
                </label>
                <div className="full photogrid">
                  {(edit.photo_paths || []).map((p, i) => (
                    <div className="photopreview" key={i}>
                      {p.startsWith("data:") || photos[p] ? (
                        <img
                          src={p.startsWith("data:") ? p : photos[p]}
                          alt="Model"
                        />
                      ) : (
                        <span>Uploaded</span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          patch(
                            "photo_paths",
                            edit.photo_paths.filter((_, j) => j !== i),
                          )
                        }
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
                <label className="full">
                  Notes
                  <textarea
                    rows="3"
                    value={edit.notes || ""}
                    onChange={(e) => patch("notes", e.target.value)}
                  />
                </label>
              </>
            )}

            {modal === "makers" && (
              <>
                <label>
                  Name *
                  <input
                    required
                    value={edit.name}
                    onChange={(e) => patch("name", e.target.value)}
                  />
                </label>
                <label>
                  Phone
                  <input
                    type="tel"
                    value={edit.phone || ""}
                    onChange={(e) => patch("phone", e.target.value)}
                  />
                </label>
              </>
            )}
          </div>

          <div className="dialogfoot">
            <button type="button" onClick={() => setModal("")}>
              Cancel
            </button>{" "}
            <button
              className="primary"
              type="submit"
              disabled={busy || uploading}
            >
              <Save size={17} />
              {busy ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Auth() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [invite, setInvite] = useState("");
  const [mode, setMode] = useState("login");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name, invite_code: invite.trim() || null },
          },
        });
        if (error) throw error;
        setMsg(
          "Account created. Check your email if confirmation is enabled. Team members must enter the invitation code provided by the owner.",
        );
      }
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <form className="authcard" onSubmit={submit}>
        <div className="brand">
          <img
            className="brandmark"
            src="/logo.png"
            alt="GMakers Manager logo"
          />
          <div>
            <strong>GMakers Manager</strong>
            <small>Team sign in</small>
          </div>
        </div>
        <h2>{mode === "login" ? "Welcome back" : "Create account"}</h2>

        {mode === "signup" && (
          <>
            <label>
              Full name
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Team invite code (leave blank only for the first owner)
              <input
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
              />
            </label>
          </>
        )}

        <label>
          Email
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            minLength={6}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>

        <button className="primary" disabled={busy}>
          {busy
            ? "Please wait..."
            : mode === "login"
              ? "Sign in"
              : "Create account"}
        </button>
        {msg && <p className="muted">{msg}</p>}
        <button
          type="button"
          className="link"
          onClick={() => setMode(mode === "login" ? "signup" : "login")}
        >
          {mode === "login"
            ? "Create a new account"
            : "Already have an account? Sign in"}
        </button>
      </form>
    </div>
  );
}

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("GMakers Manager error:", error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24 }}>
          <h2>GMakers Manager encountered an error</h2>
          <p>Please copy this error message:</p>
          <pre
            style={{
              whiteSpace: "pre-wrap",
              background: "#f5f5f5",
              padding: 16,
            }}
          >
            {String(this.state.error)}
          </pre>
          <button onClick={() => window.location.reload()}>Reload App</button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function GMakersManager() {
  return (
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}
