"use client";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Image, { type StaticImageData } from "next/image";
import { useRef } from "react";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP, ScrollTrigger);

/**
 * A real screenshot in the reader's theme. It slides level as it comes into view.
 * A whole desktop screen is unreadable on a phone, so `focus` picks the part to close in on there.
 */
export function Shot({ light, dark, alt, sizes, className, focus }: { light: StaticImageData; dark: StaticImageData; alt: string; sizes: string; className?: string; focus?: string }) {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference) and (min-width: 768px)", () => {
      gsap.fromTo(root.current, { y: 56, rotationX: 7, transformPerspective: 1600, transformOrigin: "50% 100%" }, { y: 0, rotationX: 0, ease: "none", scrollTrigger: { trigger: root.current, start: "top bottom", end: "top 42%", scrub: 0.4 } });
    });
  }, { scope: root });
  const image = cn("h-auto w-full", focus && "max-sm:aspect-[1/1.05] max-sm:object-cover");
  const style = focus ? { objectPosition: focus } : undefined;
  const fit = focus ? `(max-width: 639px) 160vw, ${sizes}` : sizes;
  return (
    <div ref={root} className={cn("overflow-hidden rounded-xl shadow-pop", className)}>
      <Image src={light} alt={alt} sizes={fit} style={style} className={cn(image, "dark:hidden")} />
      <Image src={dark} alt={alt} sizes={fit} style={style} className={cn(image, "hidden dark:block")} />
    </div>
  );
}
