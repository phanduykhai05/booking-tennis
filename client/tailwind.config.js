/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./main.tsx", "./router.tsx", "./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Giữ nguyên thang chữ đã khai báo ở @theme của bản Next để layout không đổi kích thước.
      fontSize: {
        xs: "13px",
        sm: "15px",
        base: "17px",
        lg: "19px",
        xl: "21px",
        "2xl": "25px",
        "3xl": "31px",
      },
      // Bottom sheet: nền mờ dần, bảng trượt từ đáy màn hình lên (và ngược lại khi đóng).
      keyframes: {
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "fade-out": { from: { opacity: "1" }, to: { opacity: "0" } },
        "sheet-in": { from: { transform: "translateY(100%)" }, to: { transform: "translateY(0)" } },
        "sheet-out": { from: { transform: "translateY(0)" }, to: { transform: "translateY(100%)" } },
      },
      animation: {
        "fade-in": "fade-in 220ms ease-out both",
        "fade-out": "fade-out 220ms ease-in both",
        "sheet-in": "sheet-in 320ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "sheet-out": "sheet-out 220ms ease-in both",
      },
      colors: {
        brand: {
          DEFAULT: "#0f9b58",
          dark: "#087640",
          deep: "#005b36",
          light: "#22c55e",
          soft: "#e8f6ee",
        },
        ink: {
          DEFAULT: "#18221e",
          muted: "#68716d",
        },
      },
    },
  },
  plugins: [],
};
