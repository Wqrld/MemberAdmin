import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import { initialsOf } from "../lib"

/** Photo only when the API sent one: it withholds photos without consent. */
export function PersonAvatar({
  name,
  photoUrl,
  size = "default",
  className,
}: {
  name: string
  photoUrl: string | null
  size?: "default" | "sm" | "lg"
  className?: string
}) {
  return (
    <Avatar size={size} className={cn(className)}>
      {photoUrl ? <AvatarImage src={photoUrl} alt="" /> : null}
      <AvatarFallback>{initialsOf(name)}</AvatarFallback>
    </Avatar>
  )
}
