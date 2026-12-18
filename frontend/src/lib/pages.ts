/// <reference types="vite/client" />
export const isPages = import.meta.env.MODE === "pages";
export const studioUrl = "https://www.modelscope.cn/studios/zyynoah/clauseguard";

export function openStudio() {
  window.open(studioUrl, "_blank", "noopener,noreferrer");
}
