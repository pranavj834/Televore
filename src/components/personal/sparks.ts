// Little tiles in the show's color fly off a button when something is watched.
export function sparks(button: HTMLElement) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const { left, top, width, height } = button.getBoundingClientRect();
  const color = getComputedStyle(button).getPropertyValue("--b") || "#ffc83d";
  for (let i = 0; i < 12; i++) {
    const spark = document.createElement("i");
    const angle = (i / 12) * 2 * Math.PI + Math.random() * 0.4;
    const far = 70 + Math.random() * 110;
    const [x, y] = [Math.cos(angle) * far, Math.sin(angle) * far];
    spark.className = "spark";
    spark.style.cssText = `left:${left + width / 2 - 6}px;top:${top + height / 2 - 6}px;background:${i % 3 ? color : "#fff"}`;
    document.body.append(spark);
    spark.animate(
      [
        { transform: "perspective(500px) scale(.3)" },
        { transform: `perspective(500px) translate3d(${x}px,${y - 40}px,120px) rotate3d(1,1,0,240deg)`, offset: 0.55, easing: "ease-in" },
        { transform: `perspective(500px) translate3d(${x * 1.25}px,${y + 130}px,0) rotate3d(1,1,0,520deg) scale(.4)`, opacity: 0 },
      ],
      { duration: 850 + Math.random() * 300, easing: "cubic-bezier(.1,.8,.4,1)" },
    ).onfinish = () => spark.remove();
  }
}
