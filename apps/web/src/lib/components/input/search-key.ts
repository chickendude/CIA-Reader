// Fold accents on Latin letters only. Other scripts use combining marks
// for vowels that distinguish one title from another.
export function searchKey(value: string) {
  return value.trim().toLowerCase().normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/\s+/g, ' ');
}
