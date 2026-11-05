import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import toast from "react-hot-toast";
import { AlertTriangle, ImagePlus, Upload } from "lucide-react";
import Dialog from "../../../components/Dialog";
import { useCreateMenuItem, useUpdateMenuItem } from "../../../hooks/useMenuItems";
import { imageSrc } from "../../../utils/image";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

const schema = z.object({
  item_name: z.string().trim().min(1, "Name is required").max(100, "Keep it under 100 characters"),
  category: z.string().trim().max(50, "Keep it under 50 characters"),
  selling_price: z
    .string()
    .trim()
    .min(1, "Price is required")
    .refine((v) => Number.isFinite(Number(v)) && Number(v) > 0, "Price must be greater than 0"),
  is_available: z.boolean(),
});

function checkImage(file) {
  if (!ALLOWED_TYPES.includes(file.type)) return "Use a JPEG, PNG, or WEBP image.";
  if (file.size > MAX_BYTES) return "Image must be 5 MB or smaller.";
  return "";
}

export default function ItemFormModal({ item, categories, onClose }) {
  const create = useCreateMenuItem();
  const update = useUpdateMenuItem();
  const editing = !!item;

  const {
    register, handleSubmit,
    formState: { errors, isDirty, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      item_name: item?.item_name ?? "",
      category: item?.category ?? "",
      selling_price: item ? String(Number(item.selling_price)) : "",
      is_available: item?.is_available ?? true,
    },
  });

  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [fileError, setFileError] = useState("");
  const [serverError, setServerError] = useState("");

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const dirty = isDirty || !!file;

  function handleFile(e) {
    const picked = e.target.files?.[0];
    if (!picked) return;
    const problem = checkImage(picked);
    if (problem) {
      setFileError(problem);
      e.target.value = "";
      return;
    }
    setFileError("");
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
  }

  function requestClose() {
    if (dirty && !isSubmitting && !window.confirm("Discard your unsaved changes?")) return;
    onClose();
  }

  async function onSubmit(values) {
    setServerError("");
    const body = new FormData();
    body.append("item_name", values.item_name);
    if (values.category) body.append("category", values.category);
    body.append("selling_price", values.selling_price);
    body.append("is_available", String(values.is_available));
    if (file) body.append("image", file);

    try {
      if (editing) await update.mutateAsync({ id: item.item_id, body });
      else await create.mutateAsync(body);
      toast.success(editing ? "Menu item updated" : "Menu item added");
      onClose();
    } catch (err) {
      setServerError(err.message);
    }
  }

  const shownImage = preview ?? imageSrc(item?.image_url);

  return (
    <Dialog
      title={editing ? "Edit menu item" : "Add menu item"}
      subtitle={editing ? item.item_name : "Add a dish cashiers can order."}
      size="sm"
      busy={isSubmitting}
      onClose={requestClose}
      onSubmit={handleSubmit(onSubmit)}
      footer={
        <>
          <button type="button" className="ui-btn" onClick={requestClose} disabled={isSubmitting}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={!dirty || isSubmitting}>
            {isSubmitting ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="ui-form">
        <label className="ui-field">
          <span className="ui-field__label">Name</span>
          <input className="ui-input" type="text" autoFocus aria-invalid={!!errors.item_name} {...register("item_name")} />
          {errors.item_name && <span className="ui-field__error" role="alert">{errors.item_name.message}</span>}
        </label>

        <div className="ui-row">
          <label className="ui-field">
            <span className="ui-field__label">Category <span className="ui-field__hint">Optional</span></span>
            <input
              className="ui-input"
              type="text"
              list="menu-categories"
              placeholder="Pick or type new"
              aria-invalid={!!errors.category}
              {...register("category")}
            />
            <datalist id="menu-categories">
              {categories.map((c) => <option key={c} value={c} />)}
            </datalist>
            {errors.category && <span className="ui-field__error" role="alert">{errors.category.message}</span>}
          </label>

          <label className="ui-field">
            <span className="ui-field__label">Price (₱)</span>
            <input
              className="ui-input"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              aria-invalid={!!errors.selling_price}
              {...register("selling_price")}
            />
            {errors.selling_price && <span className="ui-field__error" role="alert">{errors.selling_price.message}</span>}
          </label>
        </div>

        <div className="ui-field">
          <span className="ui-field__label">Photo <span className="ui-field__hint">Optional</span></span>
          <div className="ui-upload">
            <span className="ui-upload__preview" aria-hidden="true">
              {shownImage ? <img src={shownImage} alt="" /> : <ImagePlus size={24} />}
            </span>
            <div className="ui-upload__text">
              <label className="ui-btn ui-upload__btn">
                <Upload size={16} aria-hidden="true" />
                {shownImage ? "Replace photo" : "Upload photo"}
                <input type="file" className="sr-only" accept={ALLOWED_TYPES.join(",")} onChange={handleFile} />
              </label>
              <span className="ui-field__hint">JPEG, PNG or WEBP, up to 5 MB.</span>
            </div>
          </div>
          {fileError && <span className="ui-field__error" role="alert">{fileError}</span>}
        </div>

        <label className="ui-switch-row">
          <span>
            <span className="ui-switch-row__title">Show on the menu</span>
            <span className="ui-switch-row__hint">Cashiers can order it.</span>
          </span>
          <input type="checkbox" role="switch" className="ui-switch" {...register("is_available")} />
        </label>

        {serverError && (
          <p className="dash-alert" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{serverError}</span>
          </p>
        )}
      </div>
    </Dialog>
  );
}