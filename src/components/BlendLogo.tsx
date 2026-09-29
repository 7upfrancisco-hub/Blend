// Wordmark de Blend (brand board del usuario): "blend" en minúscula, Plus
// Jakarta Sans extrabold, azul marino con un punto rojo. Provisorio hasta que
// el usuario pase su isotipo final — cuando llegue, se reemplaza acá y cambia
// en todos lados.
export default function BlendLogo({
  className = "text-3xl",
  inverted = false,
}: {
  className?: string;
  // Sobre fondo oscuro: texto blanco, el punto sigue rojo.
  inverted?: boolean;
}) {
  return (
    <span
      className={
        "inline-flex items-baseline font-blend font-extrabold leading-none tracking-tight " +
        (inverted ? "text-white " : "text-blend-navy ") +
        className
      }
    >
      blend
      <span className="ml-[0.06em] inline-block h-[0.2em] w-[0.2em] rounded-full bg-blend-red" />
    </span>
  );
}
