import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL,
  key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const cloud = !!(url && key);

export const supabase = cloud
  ? createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null;

const LOCAL = "goldring-works-v1";

export function localLoad() {
  try {
    return (
      JSON.parse(localStorage.getItem(LOCAL)) || {
        orders: [],
        models: [],
        makers: [],
      }
    );
  } catch {
    return { orders: [], models: [], makers: [] };
  }
}

export function localSave(data) {
  try {
    localStorage.setItem(LOCAL, JSON.stringify(data));
    return true;
  } catch {
    throw Error(
      "Device storage is full. Export a backup and reduce photo sizes.",
    );
  }
}

export async function compress(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("Cannot read photo"));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(Error("Invalid image"));

      image.onload = () => {
        const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        canvas
          .getContext("2d")

          .drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.73));
      };
      image.src = reader.result;
    };

    reader.readAsDataURL(file);
  });
}

export function imageDataToBlob(data) {
  const [meta, b64] = data.split(",");
  const mime = meta.match(/data:(.*?);/)[1];
  const binary = atob(b64);
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const dateLabel = (d) =>
  d
    ? new Date(d + "T12:00:00").toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "-";

export const addDays = (d, n) => {
  if (!d) return "";

  const x = new Date(d + "T12:00:00");
  x.setDate(x.getDate() + n);

  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

export const daysTo = (d) =>
  d
    ? Math.ceil(
        (new Date(d + "T12:00:00") - new Date(today() + "T12:00:00")) /
          86400000,
      )
    : null;

export const uid = () => crypto.randomUUID();

export async function getCloudData() {
  const [o, m, w] = await Promise.all([
    supabase
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase.from("models").select("*").order("name"),
    supabase.from("makers").select("*").order("name"),
  ]);

  for (const x of [o, m, w]) if (x.error) throw x.error;
  return { orders: o.data, models: m.data, makers: w.data };
}

export async function upsertCloud(table, record) {
  const { error } = await supabase.from(table).upsert(record);
  if (error) throw error;
}
export async function removeCloud(table, id) {
  const { error } = await supabase.from(table).delete().eq("id", id);
  if (error) throw error;
}

export async function uploadPhoto(file, teamId, modelId) {
  const blob = imageDataToBlob(await compress(file));
  const path = `${teamId}

/${modelId}/${uid()}.jpg`;
  const { error } = await supabase.storage
    .from("ring-models")
    .upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}

export async function resolvePhoto(path) {
  if (!path) return "";
  if (path.startsWith("data:")) return path;
  const { data, error } = await supabase.storage
    .from("ring-models")
    .createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

// A completed order is neutral. For active orders invoice-overdue has priority;
// HM day is yellow, invoice day or HM-passed is orange, otherwise green.

export function deadlineStatus(o, reference = today()) {
  if (o.status === "completed") {
    return { tone: "none", label: "Completed" };
  }

  const currentDate = String(reference).slice(0, 10);
  const hmDate = String(o.hm_due || "").slice(0, 10);
  const invoiceDate = String(o.invoice_due || "").slice(0, 10);

  // RED: Invoice completion date has passed
  if (invoiceDate && currentDate > invoiceDate) {
    return { tone: "red", label: "Invoice overdue" };
  }

  // ORANGE: Invoice completion date is today
  if (invoiceDate && currentDate === invoiceDate) {
    return { tone: "orange", label: "Invoice due today" };
  }

  // YELLOW: Hallmark date is today
  if (hmDate && currentDate === hmDate) {
    return { tone: "yellow", label: "HM due today" };
  }

  // ORANGE: Hallmark date has passed
  if (hmDate && currentDate > hmDate) {
    return { tone: "orange", label: "HM passed - Invoice pending" };
  }

  // GREEN: Hallmark date is in the future
  return { tone: "green", label: "On schedule" };
}
