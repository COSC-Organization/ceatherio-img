export default function CoscLogo({ className = 'w-9 h-9' }) {
  return (
    <svg
      viewBox="0 0 64 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Circuit trace lines on the left */}
      <path
        d="M11 16H21L25 12"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 24H20"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M11 32H21L25 36"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Circuit terminal nodes */}
      <circle cx="8" cy="16" r="2.6" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="5.5" cy="24" r="2.6" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="8" cy="32" r="2.6" stroke="currentColor" strokeWidth="2.2" />

      {/* Outer C arc */}
      <path
        d="M52.5 14.5C49.5 9.8 44.3 6.8 38.4 6.8C29 6.8 21.4 14.5 21.4 24C21.4 33.5 29 41.2 38.4 41.2C44.3 41.2 49.5 38.2 52.5 33.5"
        stroke="currentColor"
        strokeWidth="4.2"
        strokeLinecap="round"
      />

      {/* Inner C arc */}
      <path
        d="M46.5 18.2C44.7 15.2 41.7 13.3 38.4 13.3C32.6 13.3 27.9 18.1 27.9 24C27.9 29.9 32.6 34.7 38.4 34.7C41.7 34.7 44.7 32.8 46.5 29.8"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
      />

      {/* Signature COSC warm terracotta/amber center dot */}
      <circle cx="38.5" cy="24" r="4.5" fill="#D96B27" />
    </svg>
  );
}
