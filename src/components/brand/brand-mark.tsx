import Image from "next/image";

export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <Image
      alt="Haloo"
      className={className}
      height={1280}
      src="/logo-transparent.png"
      width={1280}
    />
  );
}
