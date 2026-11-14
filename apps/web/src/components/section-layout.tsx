import { Outlet } from "@tanstack/react-router"

/**
 * Fixed frame for a section made of sibling pages: the nav is a left column on
 * large screens and a select above the content on small ones, and it never moves
 * when the page changes. Pages render only their own content.
 */
export function SectionLayout({ nav }: { nav: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-10">
      {nav}
      <Outlet />
    </div>
  )
}
