import { motion, type Variants } from 'framer-motion'
import type { ReactNode } from 'react'

// Animasi halus sesuai ketentuan Fase 1 (150-300 ms).
const containerVariants: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.04, delayChildren: 0.01 } },
}

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  },
}

const tabVariants: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
  },
}

interface Props {
  children: ReactNode
  className?: string
}

export function FadeStagger({ children, className }: Props) {
  return (
    <motion.div
      className={className}
      variants={containerVariants}
      initial="hidden"
      animate="show"
    >
      {children}
    </motion.div>
  )
}

export function FadeItem({
  children,
  className,
  index,
}: Props & { index?: number }) {
  // Stagger dibatasi pada 8 item pertama agar daftar panjang tidak lambat.
  if (typeof index === 'number' && index >= 8) {
    return <div className={className}>{children}</div>
  }
  return (
    <motion.div className={className} variants={itemVariants}>
      {children}
    </motion.div>
  )
}

export function FadeIn({ children, className }: Props) {
  return (
    <motion.div
      className={className}
      variants={itemVariants}
      initial="hidden"
      animate="show"
    >
      {children}
    </motion.div>
  )
}

export function FadeTab({ children, className }: Props) {
  return (
    <motion.div
      className={className}
      variants={tabVariants}
      initial="hidden"
      animate="show"
    >
      {children}
    </motion.div>
  )
}
