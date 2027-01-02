package com.example.tooday.app

data class AppVersion(val parts: List<Int>) : Comparable<AppVersion> {
    override fun compareTo(other: AppVersion): Int {
        for (index in parts.indices) {
            val difference = parts[index].compareTo(other.parts[index])
            if (difference != 0) return difference
        }
        return 0
    }

    companion object {
        private val PART = Regex("^[0-9]{1,5}$")

        fun parse(text: String?): AppVersion? {
            val pieces = text?.split('.') ?: return null
            if (pieces.size != 3 || pieces.any { !PART.matches(it) }) return null
            return AppVersion(pieces.map { it.toInt() })
        }

        fun isTooOld(running: String?, minimum: String?): Boolean {
            val current = parse(running) ?: return false
            val required = parse(minimum) ?: return false
            return current < required
        }
    }
}
