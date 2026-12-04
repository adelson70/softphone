/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Tema claro e simples
        background: '#F5F7FB',
        surface: '#FFFFFF',
        card: '#FFFFFF',
        line: '#E6E9F0',
        ink: '#0F172A',
        text: '#0F172A',
        muted: '#64748B',
        primary: '#2563EB',
        'primary-soft': '#EAF1FF',
        success: '#16A34A',
        'success-soft': '#E8F7EE',
        danger: '#E5484D',
        'danger-soft': '#FDECEC',
        warn: '#D97706',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 1px 2px rgba(15,23,42,.04), 0 4px 16px rgba(15,23,42,.06)',
        lift: '0 8px 30px rgba(15,23,42,.12)',
        call: '0 10px 24px -6px rgba(22,163,74,.55)',
        hang: '0 10px 24px -6px rgba(229,72,77,.55)',
      },
      keyframes: {
        'fade-in': { from: { opacity: 0 }, to: { opacity: 1 } },
        'slide-up': { from: { transform: 'translateY(24px)', opacity: 0 }, to: { transform: 'none', opacity: 1 } },
        'screen-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'none' } },
        pop: { '0%': { transform: 'scale(.6)', opacity: 0 }, '70%': { transform: 'scale(1.06)' }, '100%': { transform: 'scale(1)', opacity: 1 } },
        ring: { '0%': { transform: 'scale(1)', opacity: 0.45 }, '100%': { transform: 'scale(1.9)', opacity: 0 } },
        shake: { '0%,100%': { transform: 'none' }, '20%,60%': { transform: 'translateX(-6px)' }, '40%,80%': { transform: 'translateX(6px)' } },
        wiggle: { '0%,100%': { transform: 'rotate(0)' }, '25%': { transform: 'rotate(-12deg)' }, '75%': { transform: 'rotate(12deg)' } },
        breathe: { '0%,100%': { transform: 'scale(1)' }, '50%': { transform: 'scale(1.05)' } },
      },
      animation: {
        'fade-in': 'fade-in .2s ease-out both',
        'slide-up': 'slide-up .32s cubic-bezier(.2,.8,.2,1) both',
        'screen-up': 'screen-up .38s cubic-bezier(.2,.8,.2,1) both',
        pop: 'pop .35s cubic-bezier(.2,.8,.2,1) both',
        ring: 'ring 1.8s cubic-bezier(0,0,.2,1) infinite',
        shake: 'shake .4s ease-in-out',
        wiggle: 'wiggle .5s ease-in-out infinite',
        breathe: 'breathe 2.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}
