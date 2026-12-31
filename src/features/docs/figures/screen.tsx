"use client";
import { X, ZoomIn } from "lucide-react";
import Image, { type StaticImageData } from "next/image";
import { Dialog as D } from "radix-ui";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Shot = { light: StaticImageData; dark: StaticImageData; alt: string };

function Themed({ light, dark, alt, sizes, className }: Shot & { sizes: string; className: string }) {
  if (light === dark) return <Image src={light} alt={alt} sizes={sizes} className={className} />;
  return <><Image src={light} alt={alt} sizes={sizes} className={cn(className, "dark:hidden")} /><Image src={dark} alt={alt} sizes={sizes} className={cn(className, "hidden dark:block")} /></>;
}

/** A real screen in the reader's theme. It opens large, because a whole page is hard to read at this width. */
export function Screen(shot: Shot) {
  return (
    <D.Root>
      <D.Trigger aria-label={`Enlarge: ${shot.alt}`} className="docs-screen group relative block w-full cursor-zoom-in overflow-hidden rounded-xl bg-raised text-left shadow-pop">
        <Themed {...shot} sizes="(min-width: 800px) 736px, 94vw" className="h-auto w-full transition-transform duration-500 ease-out hoverable:group-hover:scale-[1.012]" />
        <span aria-hidden className="absolute bottom-3 right-3 flex size-8 items-center justify-center rounded-md bg-raised text-ink-2 opacity-0 shadow-pop transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"><ZoomIn className="size-4" /></span>
      </D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <D.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex overflow-auto p-3 outline-none duration-200 ease-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-98 data-[state=open]:zoom-in-97 sm:p-8">
          <D.Title className="sr-only">{shot.alt}</D.Title>
          {/* The whole surface closes it. On a phone the picture is wider than the screen and can be moved. */}
          <D.Close tabIndex={-1} aria-hidden className="m-auto block shrink-0 cursor-zoom-out overflow-hidden rounded-xl bg-raised shadow-pop"><Themed {...shot} sizes="(min-width: 640px) 94vw, 200vw" className="h-auto w-[190vw] max-w-none sm:max-h-[calc(100dvh-4rem)] sm:w-auto sm:max-w-[calc(100vw-4rem)]" /></D.Close>
          <D.Close aria-label="Close" className={cn(buttonVariants({ size: "icon" }), "fixed right-4 top-4 rounded-full")}><X /></D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
