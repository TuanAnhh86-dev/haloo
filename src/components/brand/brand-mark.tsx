import Image from "next/image";

export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <span className={`relative inline-block overflow-hidden ${className}`}>
      <Image
        alt="Haloo"
        className="absolute max-w-none mix-blend-screen"
        height={1248}
        src="/logo-transparent.png"
        style={{
          height: "187.5%",
          left: "-13.6%",
          top: "-42.1%",
          width: "125%",
        }}
        width={832}
      />
    </span>
  );
}
